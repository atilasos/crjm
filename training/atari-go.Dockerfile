FROM pytorch/pytorch:2.7.1-cuda12.8-cudnn9-runtime@sha256:c16f4c749e2d9e96878875cdf6cc45cddda1d1a36fddd371dd6f2360f1b6e2a2 AS runtime
RUN python -m pip install --no-cache-dir --no-deps \
    fastapi==0.115.14 starlette==0.46.2 uvicorn==0.34.3 \
    pydantic==2.11.7 pydantic-core==2.33.2 annotated-types==0.7.0 \
    typing-extensions==4.14.0 typing-inspection==0.4.1 \
    anyio==4.9.0 idna==3.10 sniffio==1.3.1 click==8.2.1 h11==0.16.0
ENV HOST=0.0.0.0 PORT=8100 AZ_DEVICE=cuda OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /workspace/training

FROM runtime
COPY common/ ./common/
COPY atari_go/ ./atari_go/
EXPOSE 8100
CMD ["python", "-m", "atari_go.serve"]
