# Agent Ward MCP over stdio, for Glama and anyone who runs MCP servers in a container.
# It runs the published npm bridge, pinned to the version server.json names; the bridge forwards
# to https://agentward.trade/mcp. No keys or secrets: AGENT_WARD_URL is optional and not needed.
FROM node:22-alpine
RUN npm install -g @agentward/mcp@1.0.0 && npm cache clean --force
USER node
ENTRYPOINT ["agent-ward-mcp"]
