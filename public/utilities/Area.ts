import {SceneBlock} from "./utilities";

type ExportFormat = "nbt" | "schem";
export const BLOCK_SCALE = 16;

class NbtOutput {
    private readonly bytes: number[] = [];

    byte(value: number): void { this.bytes.push(value & 0xff); }
    short(value: number): void { this.byte(value >>> 8); this.byte(value); }
    int(value: number): void {
        this.byte(value >>> 24); this.byte(value >>> 16); this.byte(value >>> 8); this.byte(value);
    }
    string(value: string): void {
        const encoded = new TextEncoder().encode(value);
        this.short(encoded.length);
        this.bytes.push(...encoded);
    }
    tag(type: number, name: string, writePayload: () => void): void {
        this.byte(type);
        this.string(name);
        writePayload();
    }
    end(): void { this.byte(0); }
    result(): Uint8Array { return new Uint8Array(this.bytes); }
}

export class Area {
    static areas: Area[] = [];
    static listeners: (() => void)[] = [];
    static resizeByFaces = false;
    static selected: Area | null = null;
    private static nextId = 0;

    readonly name: string;
    readonly bounds: any;
    readonly group: any;
    blocks: SceneBlock[] = [];
    private readonly THREE: any;
    private readonly wireframe: any;
    private handles: any[] = [];
    private readonly handleGeometry: any;
    private readonly handleMaterial: any;

    constructor(THREE: any, scene: any, min: number[], max: number[], sourceBlocks: SceneBlock[]) {
        this.name = `Area_${Area.nextId++}`;
        this.THREE = THREE;
        this.bounds = new THREE.Box3(
            new THREE.Vector3(...min),
            new THREE.Vector3(...max),
        );
        this.group = new THREE.Group();
        this.wireframe = new THREE.Box3Helper(this.bounds, 0x00ffcc);
        this.group.add(this.wireframe);

        this.handleGeometry = new THREE.SphereGeometry(3, 10, 8);
        this.handleMaterial = new THREE.MeshBasicMaterial({ color: 0xffcc00, depthTest: false });

        scene.add(this.group);
        Area.areas.push(this);
        this.refreshBlocks(sourceBlocks);
        this.rebuildHandles();

        Area.notify();
    }

    static subscribe(listener: () => void): () => void {
        this.listeners.push(listener);
        return () => {
            this.listeners = this.listeners.filter(l => l !== listener);
        }
    }

    private static notify(): void {
        this.listeners.forEach((listener) => listener());
    }

    static resetCounter(): void {
        this.nextId = 0;
    }

    static clear(): void {
        for (const area of [...Area.areas]) area.remove();
        Area.selected = null;
        Area.sourceBlocks = [];
        Area.notify();
    }

    static select(area: Area | null): void {
        Area.selected = area;
        for (const item of Area.areas) {
            for (const handle of item.handles) handle.visible = item === area;
        }
        Area.notify();
    }

    static pickArea(raycaster: any): Area | null {
        let closest: Area | null = null;
        let closestDistance = Infinity;
        const firstArea = Area.areas[0];
        if (!firstArea) return null;
        const point = new firstArea.THREE.Vector3();
        for (const area of Area.areas) {
            if (raycaster.ray.intersectBox(area.bounds, point)) {
                const distance = raycaster.ray.origin.distanceTo(point);
                if (distance < closestDistance) {
                    closest = area;
                    closestDistance = distance;
                }
            }
        }
        return closest;
    }

    static createAtCamera(THREE: any, scene: any, camera: any): Area {
        const direction = camera.getWorldDirection(new THREE.Vector3());
        const center = camera.position.clone().addScaledVector(direction, 80).toArray()
            .map((value: number) => Math.round(value / BLOCK_SCALE) * BLOCK_SCALE);
        const halfSize = (3 * BLOCK_SCALE) / 2;
        return new Area(
            THREE,
            scene,
            center.map((value: number) => value - halfSize),
            center.map((value: number) => value + halfSize),
            Area.sourceBlocks,
        );
    }

    static createForEachStructure(THREE: any, scene: any, blocks: SceneBlock[]): Area[] {
        Area.clear();
        Area.setSourceBlocks(blocks);
        const byPosition = new Map(blocks.map(block => [block.pos.join(","), block]));
        const visited = new Set<string>();
        const neighbors: [number, number, number][] = [];
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
            if (dx || dy || dz) neighbors.push([dx, dy, dz]);
        }
        const created: Area[] = [];

        for (const block of blocks) {
            const startKey = block.pos.join(",");
            if (visited.has(startKey)) continue;

            const component: SceneBlock[] = [];
            const queue = [block];
            visited.add(startKey);
            const min = [...block.pos];
            const max = [...block.pos];

            for (let cursor = 0; cursor < queue.length; cursor++) {
                const current = queue[cursor];
                component.push(current);
                for (let axis = 0; axis < 3; axis++) {
                    min[axis] = Math.min(min[axis], current.pos[axis]);
                    max[axis] = Math.max(max[axis], current.pos[axis]);
                }
                for (const [dx, dy, dz] of neighbors) {
                    const position: [number, number, number] = [
                        current.pos[0] + dx,
                        current.pos[1] + dy,
                        current.pos[2] + dz,
                    ];
                    const key = position.join(",");
                    const next = byPosition.get(key);
                    if (next && !visited.has(key)) {
                        visited.add(key);
                        queue.push(next);
                    }
                }
            }

            created.push(new Area(
                THREE,
                scene,
                min.map(value => (value - 0.5) * BLOCK_SCALE),
                max.map(value => (value + 0.5) * BLOCK_SCALE),
                component,
            ));
        }
        return created;
    }

    remove(): void {
        const index = Area.areas.indexOf(this);
        if (index >= 0) Area.areas.splice(index, 1);
        if (Area.selected === this) Area.select(null);
        Area.notify();
        this.group.parent?.remove(this.group);
        this.handleGeometry.dispose();
        this.handleMaterial.dispose();
        this.wireframe.geometry.dispose();
        this.wireframe.material.dispose();
    }

    static toggleResizeMode(): boolean {
        Area.resizeByFaces = !Area.resizeByFaces;
        for (const area of Area.areas) area.rebuildHandles();
        return Area.resizeByFaces;
    }

    static pickHandle(raycaster: any): { area: Area; kind: "corner" | "face"; index: number } | null {
        const handles = Area.areas.flatMap(area => area.handles);
        const hit = raycaster.intersectObjects(handles, false)[0]?.object;
        return hit ? { area: hit.userData.area, kind: hit.userData.kind, index: hit.userData.index } : null;
    }

    static updateHandleScales(camera: any, viewportHeight: number): void {
        const firstArea = Area.areas[0];
        if (!viewportHeight || !firstArea) return;
        const cameraPosition = camera.getWorldPosition(new firstArea.THREE.Vector3());
        for (const area of Area.areas) for (const handle of area.handles) {
            const distance = cameraPosition.distanceTo(handle.getWorldPosition(new area.THREE.Vector3()));
            const screenRadius = 7;
            const worldRadius = distance * Math.tan(camera.fov * Math.PI / 360) * 2 * screenRadius / viewportHeight;
            handle.scale.setScalar(Math.max(0.01, worldRadius / 3));
        }
    }

    fixedCorner(corner: number): any {
        return new this.THREE.Vector3(
            corner & 1 ? this.bounds.min.x : this.bounds.max.x,
            corner & 2 ? this.bounds.min.y : this.bounds.max.y,
            corner & 4 ? this.bounds.min.z : this.bounds.max.z,
        );
    }

    cornerPosition(corner: number): any {
        return new this.THREE.Vector3(
            corner & 1 ? this.bounds.max.x : this.bounds.min.x,
            corner & 2 ? this.bounds.max.y : this.bounds.min.y,
            corner & 4 ? this.bounds.max.z : this.bounds.min.z,
        );
    }

    facePosition(face: number): any {
        const center = this.bounds.getCenter(new this.THREE.Vector3());
        if (face < 2) center.x = face === 0 ? this.bounds.min.x : this.bounds.max.x;
        else if (face < 4) center.y = face === 2 ? this.bounds.min.y : this.bounds.max.y;
        else center.z = face === 4 ? this.bounds.min.z : this.bounds.max.z;
        return center;
    }

    resizeCorner(corner: number, position: any): void {
        const fixed = this.fixedCorner(corner);
        const snapEdge = (value: number) => (Math.round(value / BLOCK_SCALE - 0.5) + 0.5) * BLOCK_SCALE;
        const x = snapEdge(position.x);
        const y = snapEdge(position.y);
        const z = snapEdge(position.z);
        this.bounds.min.set(
            corner & 1 ? fixed.x : Math.min(fixed.x - BLOCK_SCALE, x),
            corner & 2 ? fixed.y : Math.min(fixed.y - BLOCK_SCALE, y),
            corner & 4 ? fixed.z : Math.min(fixed.z - BLOCK_SCALE, z),
        );
        this.bounds.max.set(
            corner & 1 ? Math.max(fixed.x + BLOCK_SCALE, x) : fixed.x,
            corner & 2 ? Math.max(fixed.y + BLOCK_SCALE, y) : fixed.y,
            corner & 4 ? Math.max(fixed.z + BLOCK_SCALE, z) : fixed.z,
        );
        this.wireframe.updateMatrixWorld(true);
        this.updateHandlePositions();
        this.refreshBlocks(Area.sourceBlocks);
    }

    resizeFace(face: number, position: any): void {
        const axis = face < 2 ? "x" : face < 4 ? "y" : "z";
        const isMinFace = face % 2 === 0;
        const opposite = isMinFace ? this.bounds.max[axis] : this.bounds.min[axis];
        const snapped = (Math.round(position[axis] / BLOCK_SCALE - 0.5) + 0.5) * BLOCK_SCALE;
        this.bounds[isMinFace ? "min" : "max"][axis] = isMinFace
            ? Math.min(opposite - BLOCK_SCALE, snapped)
            : Math.max(opposite + BLOCK_SCALE, snapped);
        this.wireframe.updateMatrixWorld(true);
        this.updateHandlePositions();
        this.refreshBlocks(Area.sourceBlocks);
    }

    private static sourceBlocks: SceneBlock[] = [];

    static setSourceBlocks(blocks: SceneBlock[]): void {
        Area.sourceBlocks = blocks;
        for (const area of Area.areas) area.refreshBlocks(blocks);
    }

    private refreshBlocks(source: SceneBlock[]): void {
        const minX = Math.ceil(this.bounds.min.x / BLOCK_SCALE + 0.5);
        const minY = Math.ceil(this.bounds.min.y / BLOCK_SCALE + 0.5);
        const minZ = Math.ceil(this.bounds.min.z / BLOCK_SCALE + 0.5);
        const maxX = Math.floor(this.bounds.max.x / BLOCK_SCALE - 0.5);
        const maxY = Math.floor(this.bounds.max.y / BLOCK_SCALE - 0.5);
        const maxZ = Math.floor(this.bounds.max.z / BLOCK_SCALE - 0.5);
        this.blocks = source.filter(({pos: [x, y, z]}) =>
            x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ,
        );
    }

    export(format: ExportFormat): Blob {
        if (this.blocks.length === 0) throw new Error("Cannot export an area with no blocks.");
        const min = [
            Math.ceil(this.bounds.min.x / BLOCK_SCALE + 0.5),
            Math.ceil(this.bounds.min.y / BLOCK_SCALE + 0.5),
            Math.ceil(this.bounds.min.z / BLOCK_SCALE + 0.5),
        ];
        const max = [
            Math.floor(this.bounds.max.x / BLOCK_SCALE - 0.5),
            Math.floor(this.bounds.max.y / BLOCK_SCALE - 0.5),
            Math.floor(this.bounds.max.z / BLOCK_SCALE - 0.5),
        ];
        const width = max[0] - min[0] + 1;
        const height = max[1] - min[1] + 1;
        const length = max[2] - min[2] + 1;
        if (format === "schem" && [width, height, length].some(size => size > 65535)) {
            throw new Error("Sponge schematic dimensions cannot exceed 65535 blocks.");
        }

        const palette = new Map<string, number>();
        for (const block of this.blocks) {
            const state = `${block.id}${Object.keys(block.properties).length ? `[${Object.entries(block.properties).map(([key, value]) => `${key}=${value}`).join(",")}]` : ""}`;
            if (!palette.has(state)) palette.set(state, palette.size);
        }
        if (format === "schem" && !palette.has("minecraft:air")) palette.set("minecraft:air", palette.size);
        const blockState = (block: SceneBlock) => `${block.id}${Object.keys(block.properties).length ? `[${Object.entries(block.properties).map(([key, value]) => `${key}=${value}`).join(",")}]` : ""}`;
        const output = new NbtOutput();
        output.tag(10, format === "schem" ? "Schematic" : "Structure", () => {
            if (format === "schem") {
                output.tag(2, "Width", () => output.short(width));
                output.tag(2, "Height", () => output.short(height));
                output.tag(2, "Length", () => output.short(length));
                output.tag(3, "Version", () => output.int(2));
                output.tag(3, "DataVersion", () => output.int(0));
                output.tag(10, "Palette", () => {
                    for (const [state, index] of palette) output.tag(3, state, () => output.int(index));
                    output.end();
                });
                const packed: number[] = [];
                const blocksByPosition = new Map(this.blocks.map(block => [block.pos.join(","), block]));
                for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
                    const block = blocksByPosition.get(`${min[0] + x},${min[1] + y},${min[2] + z}`);
                    let value = block ? palette.get(blockState(block))! : palette.get("minecraft:air") ?? 0;
                    do {
                        let next = value & 0x7f;
                        value >>>= 7;
                        if (value) next |= 0x80;
                        packed.push(next);
                    } while (value);
                }
                output.tag(7, "BlockData", () => {
                    output.int(packed.length);
                    for (const value of packed) output.byte(value);
                });
            } else {
                output.tag(9, "size", () => {
                    output.byte(3); output.int(3);
                    output.int(width); output.int(height); output.int(length);
                });
                output.tag(9, "palette", () => {
                    output.byte(10); output.int(palette.size);
                    for (const [state] of palette) {
                        output.tag(8, "Name", () => output.string(state.split("[")[0]));
                        const properties = state.match(/\[(.*)\]$/)?.[1];
                        if (properties) output.tag(10, "Properties", () => {
                            for (const pair of properties.split(",")) {
                                const [key, value] = pair.split("=");
                                output.tag(8, key, () => output.string(value));
                            }
                            output.end();
                        });
                        output.end();
                    }
                });
                output.tag(9, "blocks", () => {
                    output.byte(10); output.int(this.blocks.length);
                    for (const block of this.blocks) {
                        output.tag(9, "pos", () => {
                            output.byte(3); output.int(3);
                            output.int(block.pos[0] - min[0]);
                            output.int(block.pos[1] - min[1]);
                            output.int(block.pos[2] - min[2]);
                        });
                        output.tag(3, "state", () => output.int(palette.get(blockState(block))!));
                        output.end();
                    }
                });
            }
            output.end();
        });
        // @ts-ignore
        return new Blob([output.result()], {type: "application/octet-stream"});
    }

    download(format: ExportFormat): void {
        const url = URL.createObjectURL(this.export(format));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `area.${format}`;
        anchor.click();
        URL.revokeObjectURL(url);
    }

    private rebuildHandles(): void {
        for (const handle of this.handles) this.group.remove(handle);
        this.handles = [];
        const count = Area.resizeByFaces ? 6 : 8;
        for (let index = 0; index < count; index++) {
            const handle = new this.THREE.Mesh(this.handleGeometry, this.handleMaterial);
            handle.userData.area = this;
            handle.userData.kind = Area.resizeByFaces ? "face" : "corner";
            handle.userData.index = index;
            handle.renderOrder = 1000;
            handle.visible = Area.selected === this;
            this.handles.push(handle);
            this.group.add(handle);
        }
        this.updateHandlePositions();
    }

    private updateHandlePositions(): void {
        for (const handle of this.handles) {
            const position = handle.userData.kind === "face"
                ? this.facePosition(handle.userData.index)
                : this.cornerPosition(handle.userData.index);
            handle.position.copy(position);
        }
    }
}