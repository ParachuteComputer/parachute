# The push gateway (README.md). Node runs the TypeScript as it is (type stripping); two dependencies, nostr-tools and
# @openparachute/push (this repo's packages/push, linked as a file: dependency). Built from the repo's root, so the
# package is in reach: compose.yml says so, or `docker build -f services/push-gateway/Dockerfile .` from the root.
# Dockerfile.dockerignore keeps the context to these two folders.
FROM node:24-alpine
WORKDIR /app/services/push-gateway
COPY packages/push/package.json /app/packages/push/package.json
COPY packages/push/src /app/packages/push/src
COPY services/push-gateway/package.json services/push-gateway/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY services/push-gateway/src ./src
# the registrations volume is the node user's (a fresh named volume takes this folder's owner)
RUN mkdir /data && chown node:node /data
USER node
ENV PUSH_GATEWAY_BIND=0.0.0.0 PUSH_GATEWAY_PORT=8790 PUSH_GATEWAY_DATA=/data
EXPOSE 8790
CMD ["node", "src/main.ts"]
