FROM node:22-slim
ENV NODE_ENV=production \
    USER_STORE=/tmp/users.json
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY shared ./shared
COPY public ./public
USER node
EXPOSE 8080
CMD ["node", "server/index.js"]
