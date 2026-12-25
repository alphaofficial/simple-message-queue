# Stage 1: Build native Blood binary
FROM ubuntu:24.04 AS builder

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl git clang lld && rm -rf /var/lib/apt/lists/*

# Install Blood toolchain
ARG BLOOD_VERSION=0.0.19
RUN curl -fsSL https://raw.githubusercontent.com/anomalyco/blood/HEAD/tools/install/install.sh | sh -s -- --version "${BLOOD_VERSION}"
ENV PATH="/root/.blood/bin:${PATH}"
ENV BLOOD_CC="clang"
ENV BLOOD_CPU="x86-64-v2"

WORKDIR /build
COPY workspace.blood package.lock ./
COPY packages ./packages

RUN blood pkg fetch --offline || blood pkg fetch
RUN blood build --release smq_server.main -o /build/simple-message-queue

# Stage 2: Minimal runtime image (zero CGO / zero libsqlite3 dependency)
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates wget && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 101 app \
    && useradd -u 101 -g 101 -M -s /usr/sbin/nologin app

WORKDIR /app
COPY --from=builder /build/simple-message-queue /app/simple-message-queue
COPY src/templates /app/src/templates
RUN chown -R 101:101 /app

USER 101:101
EXPOSE 8080
CMD ["/app/simple-message-queue"]
