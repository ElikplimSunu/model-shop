# Model Shop's buildings side in one container: the app, the drawing reader and the IFC writer. It starts with no internet and no keys.
#   docker build -t model-shop .
#   docker run --rm -p 127.0.0.1:3000:3000 -v model-shop-drawings:/app/.drawings model-shop
# The Objects page needs GPUs elsewhere and is left out. To have it: --build-arg OBJECTS=on, and its keys from the README with --env-file.
FROM node:26-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.18.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ARG OBJECTS=off
ENV MODEL_SHOP_IMAGE=1 NEXT_PUBLIC_OBJECTS=$OBJECTS NEXT_TELEMETRY_DISABLED=1
RUN pnpm run build && cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/

FROM python:3.12-slim-bookworm
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/lib/*-linux-gnu/libatomic.so.1 /usr/lib/
RUN pip install --no-cache-dir uv==0.11.32 && useradd --create-home --uid 1000 shop
WORKDIR /app
COPY --from=build --chown=shop /app/.next/standalone ./
COPY --chown=shop LICENSE LICENCES.md ./
COPY --chown=shop tools ./tools
RUN mkdir -p .drawings && chown shop /app .drawings
USER shop
ENV UV_PYTHON_DOWNLOADS=never
# the reader's and the writer's packages, once, so that no run ever has to fetch anything
# and without IfcOpenShell's three CGAL add-ons: they are GPL, and nothing here loads them (LICENCES.md)
RUN uv sync --quiet --script tools/read_drawing.py && uv sync --quiet --script tools/to_ifc.py && uv sync --quiet --script tools/check_ids.py \
 && find /home/shop \( -name 'ifcopenshell_geometry_kernel_cgal*' -o -name 'ifcopenshell_geometry_svgfill*' \) -delete
ENV UV_OFFLINE=1 NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
VOLUME /app/.drawings
EXPOSE 3000
CMD ["node", "server.js"]
