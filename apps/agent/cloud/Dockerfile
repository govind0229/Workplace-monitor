# Build stage
FROM node:20-slim AS build

# Install build dependencies for compiling better-sqlite3 native binaries
RUN apt-get update && apt-get install -y \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app

# Copy root dependencies definition
COPY package*.json ./
RUN npm install --only=production

# Final stage
FROM node:20-slim
WORKDIR /usr/src/app

# Copy node_modules from build stage
COPY --from=build /usr/src/app/node_modules ./node_modules

# Copy server code
COPY cloud/server.js ./server.js

# Create persistent directory for sqlite database
RUN mkdir -p ./data

# Expose cloud server port
EXPOSE 3001

# Run server
CMD [ "node", "server.js" ]
