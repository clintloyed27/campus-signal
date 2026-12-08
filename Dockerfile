FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node server.mjs ./
COPY --chown=node:node public ./public
USER node
ENV HOST=0.0.0.0 PORT=8080 DATA_DIR=/data SECURE_COOKIES=1
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s --retries=4 CMD ["node","-e","fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server.mjs"]
