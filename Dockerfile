FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
ENV PORT=8080
EXPOSE 8080
# The code is bind-mounted (compose.yaml), not copied: a commit changes files live and
# node --watch restarts the server in under a second. The image changes only when deps do.
CMD ["node", "--watch-path=server", "server/server.js"]
