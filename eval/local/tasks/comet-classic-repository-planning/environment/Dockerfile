FROM node:22-bookworm-slim
WORKDIR /workspace
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash git curl jq ca-certificates python3 python-is-python3 python3-yaml && rm -rf /var/lib/apt/lists/*
COPY current-comet-package.json /opt/comet-cli/package.json
RUN npm install --prefix /opt/comet-cli --omit=dev --ignore-scripts --no-audit --no-fund && \
    ln -s /opt/comet-cli/node_modules/.bin/openspec /usr/local/bin/openspec && \
    printf '#!/bin/sh\nexec node /opt/comet-current/bin/comet.js "$@"\n' > /usr/local/bin/comet && chmod 755 /usr/local/bin/comet
ARG CLAUDE_CODE_VERSION=latest
RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}
RUN useradd --create-home --shell /bin/bash agent && chown agent:agent /workspace
USER agent
ENV HOME=/home/agent ENABLE_TOOL_SEARCH=false OPENSPEC_TELEMETRY=0 OPENSPEC_NO_UPDATE_CHECK=1 COMET_DAEMON=off
RUN git config --global user.email "agent@eval.local" && git config --global user.name "Comet Eval Agent"
CMD ["bash"]
