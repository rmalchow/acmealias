# syntax=docker/dockerfile:1
#
# The service image. The binary is compiled ONCE, by scripts/release/main-build.sh: the consoles are built and
# embedded there, and bin/acmeservice-linux-<arch> is the build. This file compiles nothing; it copies that binary in,
# as picoidp's image does (deploy/Dockerfile).
#
# Build from the repository root, after bin/ holds the binaries:
#   CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o bin/acmeservice-linux-amd64 ./cmd/acmeservice   (in backend/)
#   docker build --build-arg TARGETARCH=amd64 .

# --- Stage 1: the file capability --------------------------------------
# CAP_NET_BIND_SERVICE lets the unprivileged process bind port 53 (DNS) without running as root (design D9/D15).
# A file capability is set on the binary here, in a throwaway stage: the final image has no shell and no setcap.
# The capability survives the COPY --from below.
FROM debian:bookworm-slim AS caps
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends libcap2-bin \
	&& rm -rf /var/lib/apt/lists/*
COPY bin/acmeservice-linux-${TARGETARCH} /acmeservice
RUN setcap 'cap_net_bind_service=+ep' /acmeservice

# --- Stage 2: nothing but the binary -----------------------------------
# `static` rather than `base`: the binary is CGO_ENABLED=0, so it needs no libc and no CA bundle.
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=caps /acmeservice /usr/local/bin/acmeservice
USER nonroot:nonroot
ENTRYPOINT ["/usr/local/bin/acmeservice"]
