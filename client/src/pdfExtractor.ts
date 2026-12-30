export const MAX_EXTRACTED_TEXT_BYTES = 102_400; // 100 KB cap
export const MAX_INFLATED_PDF_BYTES = 1_048_576; // 1 MB decompression bomb cap

export interface ExtractedFileResult {
  text: string;
  truncated: boolean;
  warning?: string;
}

function clampText(raw: string): { text: string; truncated: boolean } {
  const trimmed = raw.replace(/\r\n/g, '\n').trim();
  if (trimmed.length <= MAX_EXTRACTED_TEXT_BYTES) {
    return { text: trimmed, truncated: false };
  }
  return { text: trimmed.slice(0, MAX_EXTRACTED_TEXT_BYTES), truncated: true };
}

function decodePdfLiteralString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 'n') {
        out += '\n';
        i++;
      } else if (next === 'r') {
        out += '\r';
        i++;
      } else if (next === 't') {
        out += ' ';
        i++;
      } else if (next === '(' || next === ')' || next === '\\') {
        out += next;
        i++;
      } else if (/[0-7]/.test(next)) {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? '';
        if (oct) {
          out += String.fromCharCode(parseInt(oct, 8));
          i += oct.length;
        }
      } else {
        out += next;
        i++;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function extractTextFromPdfContentStream(streamText: string): string[] {
  const parts: string[] = [];
  // Match Tj and TJ text show operators inside BT...ET blocks or standalone
  const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = tjRegex.exec(streamText)) !== null) {
    const decoded = decodePdfLiteralString(m[1]).trim();
    if (decoded) parts.push(decoded);
  }

  const tjArrayRegex = /\[((?:[^\[\]]|\((?:[^()\\]|\\.)*\))*)\]\s*TJ/g;
  while ((m = tjArrayRegex.exec(streamText)) !== null) {
    const inner = m[1];
    const litRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let seg: RegExpExecArray | null;
    const joined: string[] = [];
    while ((seg = litRegex.exec(inner)) !== null) {
      joined.push(decodePdfLiteralString(seg[1]));
    }
    const line = joined.join('').trim();
    if (line) parts.push(line);
  }
  return parts;
}

async function tryDecompressFlate(bytes: Uint8Array): Promise<string | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  for (const fmt of ['deflate', 'deflate-raw'] as const) {
    try {
      const ds = new DecompressionStream(fmt);
      const writer = ds.writable.getWriter();
      const writePromise = writer.write(bytes).catch(() => {});
      const closePromise = writer.close().catch(() => {});

      const reader = ds.readable.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_INFLATED_PDF_BYTES) {
            await reader.cancel().catch(() => {});
            await writer.abort().catch(() => {});
            await Promise.allSettled([writePromise, closePromise]);
            throw new Error('PDF stream exceeds 1 MB inflated safety cap.');
          }
          chunks.push(value);
        }
      }
      await Promise.allSettled([writePromise, closePromise]);

      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const ch of chunks) {
        merged.set(ch, offset);
        offset += ch.byteLength;
      }
      return new TextDecoder('latin1').decode(merged);
    } catch (err) {
      if (err instanceof Error && err.message.includes('1 MB inflated safety cap')) {
        throw err;
      }
      // Try next format
    }
  }
  return null;
}

export async function extractContractFromFile(file: File): Promise<ExtractedFileResult> {
  const name = file.name.toLowerCase();

  if (name.endsWith('.txt') || name.endsWith('.md') || file.type.startsWith('text/')) {
    const raw =
      typeof file.text === 'function'
        ? await file.text()
        : await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => reject(new Error('Failed to read text file.'));
            reader.readAsText(file);
          });
    const clamped = clampText(raw);
    return {
      text: clamped.text,
      truncated: clamped.truncated,
      warning: clamped.truncated ? 'File exceeded 100 KB and was truncated to 100 KB.' : undefined,
    };
  }

  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    const buffer = await file.arrayBuffer();
    const rawBytes = new Uint8Array(buffer);
    const latin1 = new TextDecoder('latin1').decode(rawBytes);

    if (/\/Encrypt\b/.test(latin1)) {
      throw new Error(
        'This PDF appears to be encrypted. Please copy and paste the contract clauses directly into the editor.',
      );
    }

    const extractedChunks: string[] = [];

    // 1. Scan uncompressed text blocks directly
    extractedChunks.push(...extractTextFromPdfContentStream(latin1));

    // 2. Scan stream ... endstream blocks (decompress FlateDecode streams via DecompressionStream)
    let cursor = 0;
    let streamCount = 0;
    while (cursor < latin1.length && streamCount < 150) {
      const sIdx = latin1.indexOf('stream', cursor);
      if (sIdx < 0) break;
      const eIdx = latin1.indexOf('endstream', sIdx + 6);
      if (eIdx < 0) break;
      streamCount++;

      // Check preceding object dictionary for FlateDecode
      const dictWindow = latin1.slice(Math.max(0, sIdx - 220), sIdx);
      let dataStart = sIdx + 6;
      if (latin1[dataStart] === '\r' && latin1[dataStart + 1] === '\n') dataStart += 2;
      else if (latin1[dataStart] === '\n' || latin1[dataStart] === '\r') dataStart += 1;

      let dataEnd = eIdx;
      if (latin1[dataEnd - 1] === '\n') dataEnd--;
      if (latin1[dataEnd - 1] === '\r') dataEnd--;

      if (dataEnd > dataStart) {
        if (/\/FlateDecode\b/.test(dictWindow)) {
          const slice = rawBytes.slice(dataStart, dataEnd);
          const decoded = await tryDecompressFlate(slice);
          if (decoded) {
            extractedChunks.push(...extractTextFromPdfContentStream(decoded));
          }
        } else {
          const plain = latin1.slice(dataStart, dataEnd);
          extractedChunks.push(...extractTextFromPdfContentStream(plain));
        }
      }
      cursor = eIdx + 9;
    }

    const combined = extractedChunks.join('\n').replace(/[ \t]{2,}/g, ' ').trim();
    if (combined.length < 15) {
      throw new Error(
        'No extractable text found in PDF (it may be scanned/image-only or use custom font encoding). Please paste the contract text directly instead.',
      );
    }

    const clamped = clampText(combined);
    return {
      text: clamped.text,
      truncated: clamped.truncated,
      warning: clamped.truncated ? 'Extracted PDF text exceeded 100 KB and was truncated.' : undefined,
    };
  }

  throw new Error('Unsupported file format. Please drop a .txt, .md, or .pdf file.');
}
