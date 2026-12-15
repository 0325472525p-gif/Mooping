FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl xz-utils unzip libgl1 libegl1 libx11-6 libxext6 libxi6 \
    libxrender1 libxrandr2 libxcursor1 libxinerama1 libxcomposite1 \
    libxdamage1 libxxf86vm1 libxfixes3 libxkbcommon0 libsm6 libice6 \
    libfreetype6 libasound2 && rm -rf /var/lib/apt/lists/*

ARG BLENDER_VERSION=5.2.2
RUN curl -fsSL "https://download.blender.org/release/Blender5.2/blender-${BLENDER_VERSION}-linux-x64.tar.xz" \
    -o /tmp/blender.tar.xz && mkdir -p /opt/blender && \
    tar -xJf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 && \
    rm /tmp/blender.tar.xz

ENV MOOPING_BLENDER=/opt/blender/blender
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY public ./public
COPY backend ./backend
RUN mkdir -p /app/work/sollumz-2.9.1 && \
    curl -fsSL 'https://github.com/Sollumz/Sollumz/releases/download/v2.9.1/Sollumz.zip' \
    -o /tmp/sollumz.zip && \
    unzip -q /tmp/sollumz.zip -d /app/work/sollumz-2.9.1 && \
    rm /tmp/sollumz.zip
RUN VITE_CLOUD=1 npm run build

RUN PYTHON_BIN="$(find /opt/blender/5.2/python/bin -maxdepth 1 -name 'python3*' -type f | head -n 1)" && \
    test -n "$PYTHON_BIN" && "$PYTHON_BIN" -m ensurepip --upgrade && \
    "$PYTHON_BIN" -m pip install --no-cache-dir --target /app/work/python-packages \
    --extra-index-url https://static.cfx.re/whl/ \
    szio==1.4.0 pymateria==0.2.1 Pillow==12.0.0

ENV NODE_ENV=production
CMD ["node", "backend/server.mjs"]
