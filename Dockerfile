FROM node:22-alpine
WORKDIR /app

# Install the only dependency (MediaPipe Tasks Vision) from the lockfile.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# Download the MediaPipe model files at build time. If this fails the app still starts:
# the browser falls back to Google's CDN, and without it only the camera features are off.
RUN sh scripts/fetch-models.sh

ENV PORT=3000
EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
