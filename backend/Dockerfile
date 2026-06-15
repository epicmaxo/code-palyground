FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
# We need to install docker CLI in the backend container so it can run 'docker' commands via the mounted socket
RUN apk add --no-cache docker-cli
COPY . .
EXPOSE 4000
ENV PORT=4000
CMD ["node", "index.js"]
