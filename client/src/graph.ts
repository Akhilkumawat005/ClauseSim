import type { ContractAST, EvaluationResult } from '/shared/schema.ts';
import { clearEl, el, svgEl } from './dom.ts';

export interface BlastRadiusState {
  active: boolean;
  focusLabel: string;
  upstreamVars: string[];
  relatedNodeIds: Set<string>;
  relatedTransitionIds: Set<string>;
  relatedClauseRefs: Set<string>;
}

export interface GraphOptions {
  container: HTMLElement;
  onSelectClauseRef: (clauseRef: string) => void;
}

export class StateGraphCanvas {
  private container: HTMLElement;
  private onSelectClauseRef: (clauseRef: string) => void;
  private contract: ContractAST | null = null;
  private evaluation: EvaluationResult | null = null;
  private blastRadius: BlastRadiusState | null = null;
  private nodePositions = new Map<string, { x: number; y: number }>();

  private panX = 36;
  private panY = 50;
  private zoom = 0.9;
  private stageEl: HTMLElement | null = null;
  private svgEl: SVGSVGElement | null = null;
  private nodesLayer: HTMLElement | null = null;
  private labelsLayer: HTMLElement | null = null;
  private zoomLabelEl: HTMLElement | null = null;
  private viewportEl: HTMLElement | null = null;

  private isPanning = false;
  private panStartX = 0;
  private panStartY = 0;

  private draggingNodeId: string | null = null;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private dragMoved = false;

  constructor(opts: GraphOptions) {
    this.container = opts.container;
    this.onSelectClauseRef = opts.onSelectClauseRef;
    this.mountBase();
  }

  private mountBase(): void {
    clearEl(this.container);

    this.zoomLabelEl = el('span', {
      id: 'zoom-pct',
      styles: {
        fontFamily: 'var(--font-mono)',
        fontVariantNumeric: 'tabular-nums',
        fontSize: '10.5px',
        minWidth: '38px',
        textAlign: 'center',
        color: 'var(--text-secondary)',
      },
      textContent: '90%',
    });

    const zoomOutBtn = el('button', {
      className: 'btn btn-ghost btn-sm',
      id: 'btn-zoom-out',
      title: 'Zoom Out',
      textContent: '-',
      onClick: () => {
        this.zoom = Math.max(0.24, this.zoom - 0.1);
        this.applyTransform();
      },
    });
    const zoomInBtn = el('button', {
      className: 'btn btn-ghost btn-sm',
      id: 'btn-zoom-in',
      title: 'Zoom In',
      textContent: '+',
      onClick: () => {
        this.zoom = Math.min(1.8, this.zoom + 0.12);
        this.applyTransform();
      },
    });
    const fitBtn = el('button', {
      className: 'btn btn-ghost btn-sm',
      id: 'btn-fit-view',
      title: 'Fit Graph (Shortcut: 0)',
      textContent: 'Fit',
      onClick: () => this.fitView(),
    });

    const miniLegend = el(
      'div',
      { className: 'graph-mini-legend' },
      el('span', { className: 'legend-item' }, el('span', { className: 'status-dot dot-accent' }), 'Active Path'),
      el('span', { className: 'legend-item' }, el('span', { className: 'status-dot dot-crimson' }), 'Triggered Trap'),
      el('span', { className: 'legend-item' }, el('span', { className: 'status-dot dot-emerald' }), 'Statute Override'),
    );

    const zoomPill = el('div', { className: 'zoom-pill' }, zoomOutBtn, this.zoomLabelEl, zoomInBtn, fitBtn);

    this.svgEl = svgEl('svg', { class: 'graph-svg', id: 'graph-svg' });
    this.labelsLayer = el('div', { id: 'graph-labels' });
    this.nodesLayer = el('div', { id: 'graph-nodes' });
    this.stageEl = el('div', { className: 'graph-stage', id: 'graph-stage' }, this.svgEl, this.labelsLayer, this.nodesLayer);
    this.viewportEl = el('div', { className: 'graph-viewport', id: 'graph-viewport' }, this.stageEl);

    this.container.appendChild(this.viewportEl);
    this.container.appendChild(miniLegend);
    this.container.appendChild(zoomPill);

    this.viewportEl.addEventListener('mousedown', (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.state-node')) return;
      this.isPanning = true;
      this.panStartX = e.clientX - this.panX;
      this.panStartY = e.clientY - this.panY;
    });

    window.addEventListener('mousemove', (e: MouseEvent) => {
      if (this.draggingNodeId && this.contract && this.viewportEl) {
        this.dragMoved = true;
        const rect = this.viewportEl.getBoundingClientRect();
        const x = (e.clientX - rect.left - this.panX) / this.zoom - this.dragOffsetX;
        const y = (e.clientY - rect.top - this.panY) / this.zoom - this.dragOffsetY;
        this.nodePositions.set(this.draggingNodeId, { x: Math.round(x), y: Math.round(y) });
        this.renderGraphContent();
        return;
      }
      if (this.isPanning) {
        this.panX = e.clientX - this.panStartX;
        this.panY = e.clientY - this.panStartY;
        this.applyTransform();
      }
    });

    window.addEventListener('mouseup', () => {
      this.isPanning = false;
      this.draggingNodeId = null;
    });

    this.viewportEl.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        this.zoom = Math.min(1.8, Math.max(0.24, this.zoom * factor));
        this.applyTransform();
      },
      { passive: false },
    );

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        this.fitView();
      });
      ro.observe(this.viewportEl);
    }

    this.applyTransform();
  }

  public setData(
    contract: ContractAST,
    evaluation: EvaluationResult,
    resetPositions = false,
    blastRadius: BlastRadiusState | null = null,
  ): void {
    const isNewContract = this.contract?.id !== contract.id || resetPositions;
    this.contract = contract;
    this.evaluation = evaluation;
    this.blastRadius = blastRadius;

    if (isNewContract) {
      this.nodePositions.clear();
      for (const s of contract.states) {
        this.nodePositions.set(s.id, { ...s.position });
      }
      requestAnimationFrame(() => this.fitView());
    }
    this.renderGraphContent();
  }

  public setBlastRadius(blastRadius: BlastRadiusState | null): void {
    this.blastRadius = blastRadius;
    this.renderGraphContent();
  }

  public fitView(): void {
    if (!this.contract) return;
    const vw = this.viewportEl?.clientWidth || 720;
    const vh = this.viewportEl?.clientHeight || 360;
    const xs = Array.from(this.nodePositions.values()).map((p) => p.x);
    const ys = Array.from(this.nodePositions.values()).map((p) => p.y);
    if (xs.length === 0) return;

    const minX = Math.min(...xs);
    const maxX = Math.max(...xs) + 220;
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys) + 96;

    const spanW = Math.max(280, maxX - minX);
    const spanH = Math.max(180, maxY - minY);
    const availW = Math.max(180, vw - 44);
    const availH = Math.max(120, vh - 88);
    this.zoom = Math.min(1.02, Math.max(0.24, Math.min(availW / spanW, availH / spanH)));
    this.panX = Math.round((vw - spanW * this.zoom) / 2 - minX * this.zoom);
    this.panY = Math.round((vh - 38 - spanH * this.zoom) / 2 - minY * this.zoom);
    this.applyTransform();
  }

  private applyTransform(): void {
    if (this.stageEl) {
      this.stageEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    }
    if (this.zoomLabelEl) {
      this.zoomLabelEl.textContent = `${Math.round(this.zoom * 100)}%`;
    }
  }

  private buildSvgDefs(): SVGDefsElement {
    const mkArrow = (id: string, fill: string) =>
      svgEl(
        'marker',
        {
          id,
          viewBox: '0 0 10 10',
          refX: 9,
          refY: 5,
          markerWidth: 6,
          markerHeight: 6,
          orient: 'auto-start-reverse',
        },
        svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill }),
      );

    return svgEl(
      'defs',
      {},
      mkArrow('arrow-idle', '#475569'),
      mkArrow('arrow-active', '#38bdf8'),
      mkArrow('arrow-trap', '#ef4444'),
      mkArrow('arrow-blast', '#f59e0b'),
    );
  }

  private renderGraphContent(): void {
    if (!this.contract || !this.evaluation || !this.svgEl || !this.nodesLayer || !this.labelsLayer) return;

    clearEl(this.svgEl);
    clearEl(this.labelsLayer);
    clearEl(this.nodesLayer);

    this.svgEl.appendChild(this.buildSvgDefs());

    const activeTransitions = new Set(this.evaluation.activeTransitionIds);
    const traversedStates = new Set(this.evaluation.traversedStateIds);
    const overriddenRefs = new Set(this.evaluation.statutoryOverrides.map((o) => o.clauseRef));
    const currentState = this.evaluation.activeStateId;
    const blast = this.blastRadius?.active ? this.blastRadius : null;

    const nodeWidth = 210;
    const nodeHeight = 80;

    for (const tr of this.contract.transitions) {
      const fromPos = this.nodePositions.get(tr.from);
      const toPos = this.nodePositions.get(tr.to);
      if (!fromPos || !toPos) continue;

      const toNode = this.contract.states.find((s) => s.id === tr.to);
      const isActive = activeTransitions.has(tr.id);
      const isTrapEdge =
        isActive && (toNode?.type === 'trap' || toNode?.type === 'penalty' || toNode?.type === 'deadlock');
      const inBlast = blast ? blast.relatedTransitionIds.has(tr.id) : true;

      const x1 = fromPos.x + nodeWidth;
      const y1 = fromPos.y + nodeHeight / 2;
      const x2 = toPos.x;
      const y2 = toPos.y + nodeHeight / 2;
      const dx = Math.max(55, Math.abs(x2 - x1) * 0.52);
      const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

      const clsParts = ['edge-path'];
      if (isTrapEdge) clsParts.push('trap-active');
      else if (isActive) clsParts.push('active');
      if (blast && !inBlast) clsParts.push('dimmed');
      if (blast && inBlast && !isActive) clsParts.push('blast-highlight');

      const marker =
        blast && inBlast && !isActive
          ? 'url(#arrow-blast)'
          : isTrapEdge
            ? 'url(#arrow-trap)'
            : isActive
              ? 'url(#arrow-active)'
              : 'url(#arrow-idle)';

      this.svgEl.appendChild(svgEl('path', { class: clsParts.join(' '), d, 'marker-end': marker }));

      const mx = 0.125 * x1 + 0.375 * (x1 + dx) + 0.375 * (x2 - dx) + 0.125 * x2;
      const my = 0.5 * (y1 + y2);
      const pillCls = [
        'edge-label-pill',
        isTrapEdge ? 'trap-active' : isActive ? 'active' : '',
        blast && !inBlast ? 'dimmed' : '',
      ]
        .filter(Boolean)
        .join(' ');
      this.labelsLayer.appendChild(
        el('div', {
          className: pillCls,
          styles: { left: `${mx}px`, top: `${my}px` },
          textContent: tr.label,
        }),
      );
    }

    for (const s of this.contract.states) {
      const pos = this.nodePositions.get(s.id) ?? s.position;
      const isCurrent = s.id === currentState;
      const isTraversed = traversedStates.has(s.id);
      const isStatuteOverridden = Boolean(s.clauseRef && overriddenRefs.has(s.clauseRef));
      const inBlast = blast ? blast.relatedNodeIds.has(s.id) : true;

      const cls = [
        'state-node',
        `type-${s.type}`,
        isTraversed ? 'traversed' : '',
        isCurrent ? 'current' : '',
        blast && !inBlast ? 'dimmed' : '',
        blast && inBlast ? 'blast-highlight' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const topRow = el(
        'div',
        { className: 'node-top' },
        el('span', { className: 'node-clause', textContent: s.clauseRef ?? 'State' }),
      );

      if (isStatuteOverridden) {
        topRow.appendChild(el('span', { className: 'node-status terminal', textContent: 'STATUTE' }));
      } else if (isCurrent) {
        const badgeCls =
          s.type === 'trap' || s.type === 'penalty'
            ? 'node-status trap'
            : s.type === 'deadlock'
              ? 'node-status deadlock'
              : s.type === 'terminal'
                ? 'node-status terminal'
                : 'node-status active';
        const badgeText =
          s.type === 'trap' || s.type === 'penalty'
            ? 'TRIGGERED'
            : s.type === 'deadlock'
              ? 'DEADLOCK'
              : s.type === 'terminal'
                ? 'SETTLED'
                : 'CURRENT';
        topRow.appendChild(el('span', { className: badgeCls, textContent: badgeText }));
      } else if (isTraversed) {
        topRow.appendChild(el('span', { className: 'node-status active', textContent: 'PATH' }));
      }

      const nodeEl = el(
        'div',
        {
          className: cls,
          role: 'button',
          tabindex: '0',
          'aria-label': `${s.clauseRef ?? 'State'}: ${s.label} — ${s.subtitle}`,
          'data-node-id': s.id,
          'data-clause-ref': s.clauseRef ?? '',
          styles: { left: `${pos.x}px`, top: `${pos.y}px` },
        },
        topRow,
        el('div', { className: 'node-title', textContent: s.label }),
        el('div', { className: 'node-sub', textContent: s.subtitle }),
      );

      nodeEl.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (s.clauseRef) {
            this.onSelectClauseRef(s.clauseRef);
          }
        }
      });

      nodeEl.addEventListener('mousedown', (e: MouseEvent) => {
        e.stopPropagation();
        if (!this.viewportEl) return;
        const p = this.nodePositions.get(s.id);
        if (!p) return;
        const rect = this.viewportEl.getBoundingClientRect();
        this.draggingNodeId = s.id;
        this.dragMoved = false;
        this.dragOffsetX = (e.clientX - rect.left - this.panX) / this.zoom - p.x;
        this.dragOffsetY = (e.clientY - rect.top - this.panY) / this.zoom - p.y;
      });

      nodeEl.addEventListener('click', () => {
        if (this.dragMoved) return;
        if (s.clauseRef) {
          this.onSelectClauseRef(s.clauseRef);
        }
      });

      this.nodesLayer.appendChild(nodeEl);
    }
  }

  public exportPrintableSvg(): SVGSVGElement | null {
    if (!this.contract || !this.evaluation) return null;
    const xs = Array.from(this.nodePositions.values()).map((p) => p.x);
    const ys = Array.from(this.nodePositions.values()).map((p) => p.y);
    if (xs.length === 0) return null;

    const minX = Math.min(...xs) - 20;
    const minY = Math.min(...ys) - 20;
    const maxX = Math.max(...xs) + 240;
    const maxY = Math.max(...ys) + 115;

    const svg = svgEl('svg', {
      viewBox: `${minX} ${minY} ${maxX - minX} ${maxY - minY}`,
      width: '100%',
      class: 'print-svg',
    });

    svg.appendChild(this.buildSvgDefs());

    const activeTransitions = new Set(this.evaluation.activeTransitionIds);
    const traversedStates = new Set(this.evaluation.traversedStateIds);
    const currentState = this.evaluation.activeStateId;
    const nodeWidth = 210;
    const nodeHeight = 80;

    for (const tr of this.contract.transitions) {
      const fromPos = this.nodePositions.get(tr.from);
      const toPos = this.nodePositions.get(tr.to);
      if (!fromPos || !toPos) continue;
      const toNode = this.contract.states.find((s) => s.id === tr.to);
      const isActive = activeTransitions.has(tr.id);
      const isTrap =
        isActive && (toNode?.type === 'trap' || toNode?.type === 'penalty' || toNode?.type === 'deadlock');

      const x1 = fromPos.x + nodeWidth;
      const y1 = fromPos.y + nodeHeight / 2;
      const x2 = toPos.x;
      const y2 = toPos.y + nodeHeight / 2;
      const dx = Math.max(55, Math.abs(x2 - x1) * 0.52);
      const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

      svg.appendChild(
        svgEl('path', {
          d,
          fill: 'none',
          stroke: isTrap ? '#ef4444' : isActive ? '#38bdf8' : '#475569',
          'stroke-width': isActive ? 3 : 1.5,
          'marker-end': isTrap ? 'url(#arrow-trap)' : isActive ? 'url(#arrow-active)' : 'url(#arrow-idle)',
        }),
      );
    }

    for (const s of this.contract.states) {
      const pos = this.nodePositions.get(s.id) ?? s.position;
      const isCurrent = s.id === currentState;
      const isTraversed = traversedStates.has(s.id);
      const stroke = isCurrent
        ? s.type === 'trap' || s.type === 'penalty'
          ? '#ef4444'
          : s.type === 'deadlock'
            ? '#a855f7'
            : '#38bdf8'
        : isTraversed
          ? '#38bdf8'
          : '#334155';

      const g = svgEl('g');
      g.appendChild(
        svgEl('rect', {
          x: pos.x,
          y: pos.y,
          width: nodeWidth,
          height: nodeHeight,
          rx: 10,
          fill: isCurrent ? '#17253e' : '#131c2e',
          stroke,
          'stroke-width': isCurrent ? 2.5 : 1.5,
        }),
      );
      g.appendChild(
        svgEl(
          'text',
          { x: pos.x + 10, y: pos.y + 20, fill: '#38bdf8', 'font-size': 10, 'font-family': 'monospace' },
          `${s.clauseRef ?? 'State'}${isCurrent ? ' [ACTIVE]' : ''}`,
        ),
      );
      g.appendChild(
        svgEl(
          'text',
          { x: pos.x + 10, y: pos.y + 42, fill: '#f1f5f9', 'font-size': 12, 'font-weight': 'bold' },
          s.label,
        ),
      );
      g.appendChild(
        svgEl(
          'text',
          { x: pos.x + 10, y: pos.y + 62, fill: '#94a3b8', 'font-size': 10 },
          s.subtitle.slice(0, 32),
        ),
      );
      svg.appendChild(g);
    }

    return svg;
  }
}
