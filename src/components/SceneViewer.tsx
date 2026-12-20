import {JSX, useEffect, useRef} from "react";
import {createScene, getThree} from "block-model-renderer";
import {getMinecraftAssets} from "../../public/utilities/minecraftRenderer";
import {loadScene, type SceneBlock} from "../../public/utilities/utilities";

type SceneViewerProps = {
    file?: File;
};

type ExportFormat = "nbt" | "schem";
const BLOCK_SCALE = 16;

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

// eslint-disable-next-line react/only-export-components -- Area is intentionally exported as a viewer helper API.
export class Area {
    static areas: Area[] = [];
    static resizeByFaces = false;
    static selected: Area | null = null;
    private static nextId = 1;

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
    }

    static clear(): void {
        for (const area of [...Area.areas]) area.remove();
        Area.selected = null;
        Area.sourceBlocks = [];
    }

    static select(area: Area | null): void {
        Area.selected = area;
        for (const item of Area.areas) {
            for (const handle of item.handles) handle.visible = item === area;
        }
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

export function SceneViewer({file}: SceneViewerProps):JSX.Element {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !file) return;

        let animationFrame = 0;
        let renderer: InstanceType<Awaited<ReturnType<typeof getThree>>["WebGLRenderer"]> | null = null;
        let disposed = false;
        const pressedKeys = new Set<string>();
        let rotating = false;
        let activeResize: { area: Area; kind: "corner" | "face"; index: number; plane: any } | null = null;
        let lastPointerX = 0;
        let lastPointerY = 0;
        let lastFrameTime = 0;
        const movementSpeed = 200;
        const mouseSensitivity = 0.003;

        const onKeyDown = (event: KeyboardEvent) => {
            const key = event.key.toLowerCase();
            if (key === "f") {
                event.preventDefault();
                if (!event.repeat) Area.toggleResizeMode();
                return;
            }
            if (key === "c") {
                event.preventDefault();
                if (!event.repeat) createAreaAtCamera?.();
                return;
            }
            if (key === "delete" || key === "backspace") {
                event.preventDefault();
                if (!event.repeat && Area.selected) {
                    Area.selected.remove();
                    activeResize = null;
                }
                return;
            }
            if (["w", "a", "s", "d", "e", "q", "shift"].includes(key)) {
                if (key !== "shift") event.preventDefault();
                pressedKeys.add(key);
            }
        };
        const onKeyUp = (event: KeyboardEvent) => pressedKeys.delete(event.key.toLowerCase());
        const onWindowBlur = () => pressedKeys.clear();
        const onPointerDown = (event: PointerEvent) => {
            if (event.button === 0 && beginAreaResize?.(event)) {
                canvas.setPointerCapture(event.pointerId);
                event.preventDefault();
                return;
            }
            if (event.button !== 2) return;
            rotating = true;
            lastPointerX = event.clientX;
            lastPointerY = event.clientY;
            void canvas.requestPointerLock();
            event.preventDefault();
        };
        const onPointerMove = (event: PointerEvent) => {
            if (activeResize) {
                updateAreaResize?.(event);
                return;
            }
            if (!rotating) return;
            const pointerLocked = document.pointerLockElement === canvas;
            const deltaX = pointerLocked ? event.movementX : event.clientX - lastPointerX;
            const deltaY = pointerLocked ? event.movementY : event.clientY - lastPointerY;
            lastPointerX = event.clientX;
            lastPointerY = event.clientY;
            rotateCamera?.(deltaX, deltaY);
        };
        const stopRotating = (event: PointerEvent) => {
            if (event.button === 0) {
                activeResize = null;
                return;
            }
            if (event.button !== 2) return;
            rotating = false;
            if (document.pointerLockElement === canvas) document.exitPointerLock();
        };
        const cancelRotation = () => {
            rotating = false;
            activeResize = null;
            if (document.pointerLockElement === canvas) document.exitPointerLock();
        };
        const onPointerLockChange = () => {
            if (document.pointerLockElement !== canvas) rotating = false;
        };
        const onContextMenu = (event: MouseEvent) => event.preventDefault();

        let rotateCamera: ((deltaX: number, deltaY: number) => void) | undefined;
        let beginAreaResize: ((event: PointerEvent) => boolean) | undefined;
        let updateAreaResize: ((event: PointerEvent) => void) | undefined;
        let createAreaAtCamera: (() => Area) | undefined;

        async function initialize() {
            const THREE = await getThree();

            const scene = new THREE.Scene();
            scene.background = new THREE.Color(0x87ceeb);

            const camera = new THREE.PerspectiveCamera(
                60,
                1,
                0.1,
                1000
            );

            camera.position.set(160, 160, 160);
            camera.lookAt(0, 0, 0);
            createAreaAtCamera = () => Area.createAtCamera(THREE, scene, camera);
            camera.rotation.order = "YXZ";
            let yaw = Math.atan2(-camera.getWorldDirection(new THREE.Vector3()).x, -camera.getWorldDirection(new THREE.Vector3()).z);
            let pitch = Math.asin(camera.getWorldDirection(new THREE.Vector3()).y);
            rotateCamera = (deltaX, deltaY) => {
                yaw -= deltaX * mouseSensitivity;
                pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, pitch - deltaY * mouseSensitivity));
                camera.rotation.set(pitch, yaw, 0);
            };

            const raycaster = new THREE.Raycaster();
            const pointer = new THREE.Vector2();
            const resizePoint = new THREE.Vector3();
            const setPointerRay = (event: PointerEvent) => {
                // @ts-ignore
                const rect = canvas.getBoundingClientRect();
                pointer.set(
                    ((event.clientX - rect.left) / rect.width) * 2 - 1,
                    -((event.clientY - rect.top) / rect.height) * 2 + 1,
                );
                raycaster.setFromCamera(pointer, camera);
            };
            beginAreaResize = event => {
                setPointerRay(event);
                const picked = Area.pickHandle(raycaster);
                if (!picked) {
                    Area.select(Area.pickArea(raycaster));
                    return false;
                }
                Area.select(picked.area);
                const anchor = picked.kind === "corner"
                    ? picked.area.cornerPosition(picked.index)
                    : picked.area.facePosition(picked.index);
                const normal = camera.getWorldDirection(new THREE.Vector3());
                activeResize = {
                    ...picked,
                    plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, anchor),
                };
                return true;
            };
            updateAreaResize = event => {
                if (!activeResize) return;
                setPointerRay(event);
                if (raycaster.ray.intersectPlane(activeResize.plane, resizePoint)) {
                    if (activeResize.kind === "corner") activeResize.area.resizeCorner(activeResize.index, resizePoint);
                    else activeResize.area.resizeFace(activeResize.index, resizePoint);
                }
            };

            renderer = new THREE.WebGLRenderer({
                canvas,
                antialias: true
            });

            renderer.setPixelRatio(
                Math.min(window.devicePixelRatio, 2)
            );

            const resizeObserver = new ResizeObserver(() => {
                if (!canvas || !renderer) return;
                const width = canvas.clientWidth;
                const height = canvas.clientHeight;
                if (!width || !height) return;
                camera.aspect = width / height;
                camera.updateProjectionMatrix();
                renderer.setSize(width, height, false);
            });
            if (canvas) resizeObserver.observe(canvas);
            const initialWidth = canvas?.clientWidth;
            const initialHeight = canvas?.clientHeight;
            if (initialWidth && initialHeight) {
                camera.aspect = initialWidth / initialHeight;
                camera.updateProjectionMatrix();
                renderer.setSize(initialWidth, initialHeight, false);
            }

            // Draw the background while the compressed schematic and models load.
            function render() {
                if (disposed || !renderer) return;
                const now = performance.now();
                const delta = lastFrameTime ? Math.min((now - lastFrameTime) / 1000, 0.05) : 0;
                lastFrameTime = now;
                if (delta) {
                    const forward = camera.getWorldDirection(new THREE.Vector3());
                    const horizontalForward = forward.clone();
                    horizontalForward.y = 0;
                    horizontalForward.normalize();
                    const right = new THREE.Vector3().crossVectors(horizontalForward, camera.up).normalize();
                    const movement = new THREE.Vector3();
                    if (pressedKeys.has("w")) movement.add(forward);
                    if (pressedKeys.has("s")) movement.sub(forward);
                    if (pressedKeys.has("d")) movement.add(right);
                    if (pressedKeys.has("a")) movement.sub(right);
                    if (pressedKeys.has("e")) movement.y += 1;
                    if (pressedKeys.has("q")) movement.y -= 1;
                    const speedMultiplier = pressedKeys.has("shift") ? 3 : 1;
                    if (movement.lengthSq()) camera.position.add(movement.normalize().multiplyScalar(movementSpeed * speedMultiplier * delta));
                }
                // @ts-ignore
                Area.updateHandleScales(camera, canvas.clientHeight);
                renderer.render(scene, camera);
                animationFrame = requestAnimationFrame(render);
            }
            render();

            if (file === undefined) return;
            const decoded = await loadScene(file);

            if (disposed) {
                resizeObserver.disconnect();
                return;
            }

            if (decoded.length) {
                const min = [Infinity, Infinity, Infinity];
                const max = [-Infinity, -Infinity, -Infinity];
                for (const {pos} of decoded) for (let axis = 0; axis < 3; axis++) {
                    min[axis] = Math.min(min[axis], pos[axis]);
                    max[axis] = Math.max(max[axis], pos[axis]);
                }
                const center = min.map((value, axis) => (value + max[axis]) / 2);
                const radius = Math.max(...max.map((value, axis) => value - min[axis]), 1) * 1.25;
                camera.far = Math.max(10000, radius * 20); // render distance
                camera.position.set(center[0] + radius, center[1] + radius, center[2] + radius);
                camera.lookAt(center[0], center[1], center[2]);
                camera.updateProjectionMatrix();
                Area.clear();
                Area.setSourceBlocks(decoded);
                new Area(
                    THREE,
                    scene,
                    min.map(value => (value - 0.5) * BLOCK_SCALE),
                    max.map(value => (value + 0.5) * BLOCK_SCALE),
                    decoded,
                );
                Area.createForEachStructure(THREE, scene, decoded);
            } else {
                Area.clear();
                Area.setSourceBlocks([]);
            }

            const assets = await getMinecraftAssets();
            if (disposed) {
                resizeObserver.disconnect();
                return;
            }

            // Create Minecraft scene
            const handle = await createScene(assets, decoded, {
                // Large WorldEdit schematics do not need a full-world lighting solve.
                // lighting: "none",
                optimize: true,
            });

            // Add Minecraft models to Three.js scene
            scene.add(handle?.group);
            renderer?.render(scene, camera);

            return () => resizeObserver.disconnect();
        }

        let cleanup: (() => void) | undefined;

        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("keyup", onKeyUp);
        window.addEventListener("blur", onWindowBlur);
        canvas.addEventListener("pointerdown", onPointerDown);
        canvas.addEventListener("pointermove", onPointerMove);
        canvas.addEventListener("pointerup", stopRotating);
        canvas.addEventListener("pointercancel", cancelRotation);
        canvas.addEventListener("contextmenu", onContextMenu);
        document.addEventListener("pointerlockchange", onPointerLockChange);

        initialize().then(result => {
            cleanup = result;
        }).catch(error => {
            console.error(`Could not render ${file.name}`, error);
        });

        return () => {
            disposed = true;
            cancelAnimationFrame(animationFrame);
            cleanup?.();
            Area.clear();
            renderer?.dispose();
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
            window.removeEventListener("blur", onWindowBlur);
            canvas.removeEventListener("pointerdown", onPointerDown);
            canvas.removeEventListener("pointermove", onPointerMove);
            canvas.removeEventListener("pointerup", stopRotating);
            canvas.removeEventListener("pointercancel", cancelRotation);
            canvas.removeEventListener("contextmenu", onContextMenu);
            document.removeEventListener("pointerlockchange", onPointerLockChange);
            if (document.pointerLockElement === canvas) document.exitPointerLock();
        };
    }, [file]);

    return (
        <canvas ref={canvasRef} style={{
            position: "fixed",
            inset: 0,
            width: "100vw",
            height: "100vh",
            display: "block",
        }}/>
    );
}
