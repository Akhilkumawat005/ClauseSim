FROM node:24-alpine

WORKDIR /app

COPY package.json ./
COPY shared ./shared
COPY server ./server
COPY client ./client

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3005

USER node

EXPOSE 3005

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3005) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
