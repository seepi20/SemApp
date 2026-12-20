FROM node:22-alpine
WORKDIR /app
COPY handler.mjs server.mjs ./
ENV PORT=8787 TRUST_PROXY=1 NODE_ENV=production
EXPOSE 8787
USER node
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8787/health || exit 1
CMD ["node", "server.mjs"]
