# The image for tools/run_action.py --docker: what an action's script finds beside bash. Nothing in it is started by itself.
#   docker build -t writer-action tools/action-image && docker image inspect --format '{{.Id}}' writer-action
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends bash ca-certificates coreutils curl jq python3 && rm -rf /var/lib/apt/lists/*
USER 65534:65534
WORKDIR /work
