import {ChestData, JigsawData, SceneBlock} from "./utilities";

type ExportFormat = "nbt" | "schem";
export const BLOCK_SCALE = 16;

class NbtOutput {
    private readonly bytes: number[] = [];

    byte(value: number): void { this.bytes.push(value & 0xff); }
    short(value: number): void { this.byte(value >>> 8); this.byte(value); }
    int(value: number): void {
        this.byte(value >>> 24); this.byte(value >>> 16); this.byte(value >>> 8); this.byte(value);
    }
    float(value: number): void {
        const bytes = new ArrayBuffer(4);
        new DataView(bytes).setFloat32(0, value);
        for (const byte of new Uint8Array(bytes)) this.byte(byte);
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
    static selectedBlock: { area: Area; block: SceneBlock } | null = null;
    static sceneRevision = 0;
    private static nextId = 0;

    name: string;
    readonly bounds: any;
    readonly group: any;
    blocks: SceneBlock[] = [];
    private readonly THREE: any;
    private readonly wireframe: any;
    private handles: any[] = [];
    private readonly handleGeometry: any;
    private readonly handleMaterial: any;
    private readonly invisibleBlocks: any;
    private undoStack: SceneBlock[][] = [];
    private redoStack: SceneBlock[][] = [];
    private selectedBlockMarker: any;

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

        this.invisibleBlocks = new THREE.Group();
        this.invisibleBlocks.visible = Area.invisibleBlockMarkersVisible && Area.selected === this;
        this.group.add(this.invisibleBlocks);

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
        if (Area.selectedBlock?.area !== area) Area.selectBlock(null, null);
        for (const item of Area.areas) {
            item.invisibleBlocks.visible = Area.invisibleBlockMarkersVisible && item === area;
            for (const handle of item.handles) handle.visible = item === area;
        }
        Area.notify();
    }

    static selectBlock(area: Area | null, block: SceneBlock | null): void {
        Area.selectedBlock?.area.clearSelectedBlockMarker();
        Area.selectedBlock = area && block ? {area, block} : null;
        if (area && block) area.showSelectedBlockMarker(block);
        Area.notify();
    }

    static pickBlock(raycaster: any): {area: Area; block: SceneBlock} | null {
        let closest: {area: Area; block: SceneBlock} | null = null;
        let closestDistance = Infinity;
        for (const area of Area.areas) {
            if (area !== Area.selected) continue;
            const point = new area.THREE.Vector3();
            for (const block of area.selectableBlocks()) {
                const center = block.pos.map(value => value * BLOCK_SCALE);
                const box = new area.THREE.Box3(
                    new area.THREE.Vector3(center[0] - 8, center[1] - 8, center[2] - 8),
                    new area.THREE.Vector3(center[0] + 8, center[1] + 8, center[2] + 8),
                );
                if (raycaster.ray.intersectBox(box, point)) {
                    const distance = raycaster.ray.origin.distanceTo(point);
                    if (distance < closestDistance) { closest = {area, block}; closestDistance = distance; }
                }
            }
        }
        return closest;
    }

    private selectableBlocks(): SceneBlock[] {
        if (!Area.invisibleBlockMarkersVisible) return this.blocks.filter(block => !this.isAir(block));
        this.fillImplicitAirBlocks();
        return this.blocks;
    }

    private showSelectedBlockMarker(block: SceneBlock): void {
        this.clearSelectedBlockMarker();
        const geometry = new this.THREE.BoxGeometry(16.2, 16.2, 16.2);
        const edges = new this.THREE.EdgesGeometry(geometry);
        geometry.dispose();
        const marker = new this.THREE.LineSegments(edges, new this.THREE.LineBasicMaterial({color: 0xffff00, depthTest: false}));
        marker.position.set(block.pos[0] * BLOCK_SCALE, block.pos[1] * BLOCK_SCALE, block.pos[2] * BLOCK_SCALE);
        marker.renderOrder = 1000;
        this.group.add(marker);
        this.selectedBlockMarker = marker;
    }

    private clearSelectedBlockMarker(): void {
        if (!this.selectedBlockMarker) return;
        this.group.remove(this.selectedBlockMarker);
        this.selectedBlockMarker.geometry.dispose();
        this.selectedBlockMarker.material.dispose();
        this.selectedBlockMarker = null;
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

    getSize(): { x: number; y: number; z: number } {
        const size = this.bounds.getSize(new this.THREE.Vector3());
        return { x: size.x, y: size.y, z: size.z };
    }

    convertBlockToJigsaw(block: SceneBlock, data: JigsawData, orientation = "north_up"): void {
        if (!this.blocks.includes(block)) return;
        this.undoStack.push(this.blocks.map(block => ({...block, properties: {...block.properties}, jigsaw: block.jigsaw && {...block.jigsaw}, chest: block.chest && {...block.chest}})));
        this.redoStack = [];
        const finalState = `${block.id}${Object.keys(block.properties).length ? `[${Object.entries(block.properties).map(([key, value]) => `${key}=${value}`).join(",")}]` : ""}`;
        block.id = "minecraft:jigsaw";
        block.properties = {orientation};
        block.jigsaw = {...data, final_state: finalState};
        block.chest = undefined;
        Area.sceneRevision++;
        this.refreshInvisibleBlocks();
        Area.selectBlock(this, block);
        Area.notify();
    }

    convertBlockToChest(block: SceneBlock, orientation = "north"): void {
        if (!this.blocks.includes(block)) return;
        this.undoStack.push(this.blocks.map(item => ({...item, properties: {...item.properties}, jigsaw: item.jigsaw && {...item.jigsaw}, chest: item.chest && {...item.chest}})));
        this.redoStack = [];
        block.id = "minecraft:chest";
        block.properties = {facing: orientation, type: "single", waterlogged: "false"};
        block.jigsaw = undefined;
        block.chest = {loot_table: "", loot_table_seed: 0};
        Area.sceneRevision++;
        Area.selectBlock(this, block);
        Area.notify();
    }

    convertBlockToBarrel(block: SceneBlock, orientation = "north"): void {
        if (!this.blocks.includes(block)) return;
        this.undoStack.push(this.blocks.map(item => ({...item, properties: {...item.properties}, jigsaw: item.jigsaw && {...item.jigsaw}, chest: item.chest && {...item.chest}})));
        this.redoStack = [];
        block.id = "minecraft:barrel";
        block.properties = {facing: orientation, open: "false"};
        block.jigsaw = undefined;
        block.chest = {loot_table: "", loot_table_seed: 0};
        Area.sceneRevision++;
        Area.selectBlock(this, block);
        Area.notify();
    }

    convertBlockToAir(block: SceneBlock): void {
        if (!this.blocks.includes(block) || block.id === "minecraft:air") return;
        this.undoStack.push(this.blocks.map(item => ({...item, properties: {...item.properties}, jigsaw: item.jigsaw && {...item.jigsaw}, chest: item.chest && {...item.chest}})));
        this.redoStack = [];
        block.id = "minecraft:air";
        block.properties = {};
        block.jigsaw = undefined;
        block.chest = undefined;
        Area.sceneRevision++;
        this.refreshInvisibleBlocks();
        Area.selectBlock(this, block);
        Area.notify();
    }

    updateJigsawBlock(block: SceneBlock, data: JigsawData, orientation: string): void {
        if (!this.blocks.includes(block) || block.id !== "minecraft:jigsaw" || !block.jigsaw) return;
        const orientationChanged = block.properties.orientation !== orientation;
        block.jigsaw = {...data};
        block.properties = {...block.properties, orientation};
        if (orientationChanged) Area.sceneRevision++;
        Area.notify();
    }

    beginJigsawEdit(block: SceneBlock): void {
        if (!this.blocks.includes(block) || block.id !== "minecraft:jigsaw" || !block.jigsaw) return;
        this.undoStack.push(this.blocks.map(item => ({...item, properties: {...item.properties}, jigsaw: item.jigsaw && {...item.jigsaw}, chest: item.chest && {...item.chest}})));
        this.redoStack = [];
    }

    beginBlockEdit(block: SceneBlock): void {
        if (!this.blocks.includes(block) || !["minecraft:chest", "minecraft:barrel", "minecraft:decorated_pot"].includes(block.id) || !block.chest) return;
        this.undoStack.push(this.blocks.map(item => ({...item, properties: {...item.properties}, jigsaw: item.jigsaw && {...item.jigsaw}, chest: item.chest && {...item.chest}})));
        this.redoStack = [];
    }

    updateChestBlock(block: SceneBlock, data: ChestData, orientation: string): void {
        if (!this.blocks.includes(block) || !["minecraft:chest", "minecraft:barrel", "minecraft:decorated_pot"].includes(block.id) || !block.chest) return;
        block.chest = {...data};
        if (block.id !== "minecraft:decorated_pot") {
            const orientationChanged = block.properties.facing !== orientation;
            block.properties = {...block.properties, facing: orientation};
            if (orientationChanged) Area.sceneRevision++;
        }
        Area.notify();
    }

    undo(): boolean { return this.restoreHistory(this.undoStack, this.redoStack); }
    redo(): boolean { return this.restoreHistory(this.redoStack, this.undoStack); }

    private restoreHistory(from: SceneBlock[][], to: SceneBlock[][]): boolean {
        const snapshot = from.pop();
        if (!snapshot) return false;
        to.push(this.blocks.map(block => ({...block, properties: {...block.properties}, jigsaw: block.jigsaw && {...block.jigsaw}, chest: block.chest && {...block.chest}})));
        const oldByPosition = new Map(snapshot.map(block => [block.pos.join(","), block]));
        for (const block of this.blocks) {
            const old = oldByPosition.get(block.pos.join(","));
            if (old) Object.assign(block, old);
        }
        Area.sceneRevision++;
        this.refreshInvisibleBlocks();
        Area.notify();
        return true;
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
        this.clearSelectedBlockMarker();
        const index = Area.areas.indexOf(this);
        if (index >= 0) Area.areas.splice(index, 1);
        if (Area.selected === this) Area.select(null);
        Area.notify();
        this.group.parent?.remove(this.group);
        this.handleGeometry.dispose();
        this.handleMaterial.dispose();
        this.wireframe.geometry.dispose();
        this.wireframe.material.dispose();
        for (const mesh of this.invisibleBlocks.children) {
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
        this.invisibleBlocks.clear();
    }

    rename(name: string): void {
        this.name = name;
    }

    static toggleResizeMode(): boolean {
        Area.resizeByFaces = !Area.resizeByFaces;
        for (const area of Area.areas) area.rebuildHandles();
        return Area.resizeByFaces;
    }

    static invisibleBlockMarkersVisible = true;

    static toggleInvisibleBlockMarkers(): boolean {
        Area.notify();
        Area.invisibleBlockMarkersVisible = !Area.invisibleBlockMarkersVisible;
        for (const area of Area.areas) {
            area.invisibleBlocks.visible = Area.invisibleBlockMarkersVisible && Area.selected === area;
            if (Area.invisibleBlockMarkersVisible) area.refreshInvisibleBlocks();
            else area.clearInvisibleBlocks();
        }
        return Area.invisibleBlockMarkersVisible;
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

    static getSceneBlocks(): SceneBlock[] {
        const byPosition = new Map(Area.sourceBlocks.map(block => [block.pos.join(","), block]));
        for (const area of Area.areas) for (const block of area.blocks) byPosition.set(block.pos.join(","), block);
        return [...byPosition.values()];
    }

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
        this.refreshInvisibleBlocks();
    }

    private refreshInvisibleBlocks(): void {
        if (!Area.invisibleBlockMarkersVisible) {
            this.clearInvisibleBlocks();
            return;
        }
        this.clearInvisibleBlocks();
        const byPosition = new Map(this.blocks.map(block => [block.pos.join(","), block]));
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
        const baseGeometry = new this.THREE.EdgesGeometry(new this.THREE.BoxGeometry(4, 4, 4));
        const basePositions = baseGeometry.getAttribute("position").array;
        const airPositions: number[][] = [];
        const voidAirPositions: number[][] = [];
        for (let x = min[0]; x <= max[0]; x++) for (let y = min[1]; y <= max[1]; y++) for (let z = min[2]; z <= max[2]; z++) {
            const block = byPosition.get(`${x},${y},${z}`);
            if (block && block.id !== "minecraft:air" && block.id !== "minecraft:cave_air" && block.id !== "minecraft:void_air" && block.id !== "air") continue;
            (block?.id === "minecraft:void_air" ? voidAirPositions : airPositions).push([x * BLOCK_SCALE, y * BLOCK_SCALE, z * BLOCK_SCALE]);
        }
        const addMarkers = (positions: number[][], color: number) => {
            if (!positions.length) return;
            const material = new this.THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.5, depthTest: true });
            const vertices = new Float32Array(basePositions.length * positions.length);
            positions.forEach(([x, y, z], index) => {
                const offset = index * basePositions.length;
                for (let vertex = 0; vertex < basePositions.length; vertex += 3) {
                    vertices[offset + vertex] = basePositions[vertex] + x;
                    vertices[offset + vertex + 1] = basePositions[vertex + 1] + y;
                    vertices[offset + vertex + 2] = basePositions[vertex + 2] + z;
                }
            });
            const geometry = new this.THREE.BufferGeometry();
            geometry.setAttribute("position", new this.THREE.BufferAttribute(vertices, 3));
            this.invisibleBlocks.add(new this.THREE.LineSegments(geometry, material));
        };
        addMarkers(airPositions, 0x0000ff);
        addMarkers(voidAirPositions, 0xff00ff);
        baseGeometry.dispose();
    }

    private clearInvisibleBlocks(): void {
        for (const mesh of this.invisibleBlocks.children) {
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
        this.invisibleBlocks.clear();
    }

    private isAir(block: SceneBlock): boolean {
        return block.id === "minecraft:air" || block.id === "minecraft:cave_air" || block.id === "minecraft:void_air" || block.id === "air";
    }

    changeAirToVoidAir(): void {
        this.fillImplicitAirBlocks();
        for (const block of this.blocks) if (block.id === "minecraft:air" || block.id === "air") block.id = "minecraft:void_air";
        this.refreshInvisibleBlocks();
    }

    changeVoidAirToAir(): void {
        for (const block of this.blocks) {
            if (block.id === "minecraft:void_air") block.id = "minecraft:air";
        }
        this.refreshInvisibleBlocks();
    }

    changeAirToVoidAirFromTop(): void {
        this.fillAirColumn(true);
    }

    changeAirToVoidAirFromBottom(): void {
        this.fillAirColumn(false);
    }

    private fillAirColumn(fromTop: boolean): void {
        this.fillImplicitAirBlocks();
        const columns = new Map<string, SceneBlock[]>();
        for (const block of this.blocks) {
            const key = `${block.pos[0]},${block.pos[2]}`;
            const column = columns.get(key) ?? [];
            column.push(block);
            columns.set(key, column);
        }
        for (const column of columns.values()) {
            column.sort((a, b) => fromTop ? b.pos[1] - a.pos[1] : a.pos[1] - b.pos[1]);
            for (const block of column) {
                if (!this.isAir(block)) break;
                if (block.id === "minecraft:air" || block.id === "air") block.id = "minecraft:void_air";
            }
        }
        this.refreshInvisibleBlocks();
    }

    private fillImplicitAirBlocks(): void {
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
        const present = new Set(this.blocks.map(block => block.pos.join(",")));
        for (let x = min[0]; x <= max[0]; x++) for (let y = min[1]; y <= max[1]; y++) for (let z = min[2]; z <= max[2]; z++) {
            const key = `${x},${y},${z}`;
            if (!present.has(key)) this.blocks.push({ id: "minecraft:air", pos: [x, y, z], properties: {} });
        }
    }

    async export(format: ExportFormat): Promise<Blob> {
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

        const exportState = (block: SceneBlock) => `${block.id}${Object.keys(block.properties).length ? `[${Object.entries(block.properties).map(([key, value]) => `${key}=${value}`).join(",")}]` : ""}`;
        const palette = new Map<string, number>();
        for (const block of this.blocks) {
            if (format === "nbt" && block.id === "minecraft:void_air") continue;
            const state = exportState(block);
            if (!palette.has(state)) palette.set(state, palette.size);
        }
        if (format === "schem" && !palette.has("minecraft:air")) palette.set("minecraft:air", palette.size);
        const blockState = exportState;
        const output = new NbtOutput();
        const writeSchematic = (writeRootContents: () => void) => {
            output.tag(10, format === "schem" ? "Schematic" : "", writeRootContents);
        };
        writeSchematic(() => {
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
                // Minecraft 26.3+ uses lowercase `id` / `properties` in structure palettes.
                output.tag(3, "DataVersion", () => output.int(5141));
                output.tag(9, "size", () => {
                    output.byte(3); output.int(3);
                    output.int(width); output.int(height); output.int(length);
                });
                output.tag(9, "palette", () => {
                    output.byte(10); output.int(palette.size);
                    for (const [state] of palette) {
                        output.tag(8, "id", () => output.string(state.split("[")[0]));
                        const properties = state.match(/\[(.*)\]$/)?.[1];
                        if (properties) output.tag(10, "properties", () => {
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
                    const exportedBlocks = this.blocks.filter(block => block.id !== "minecraft:void_air");
                    output.byte(10); output.int(exportedBlocks.length);
                    for (const block of exportedBlocks) {
                        output.tag(9, "pos", () => {
                            output.byte(3); output.int(3);
                            output.int(block.pos[0] - min[0]);
                            output.int(block.pos[1] - min[1]);
                            output.int(block.pos[2] - min[2]);
                        });
                        output.tag(3, "state", () => output.int(palette.get(blockState(block))!));
                        if (block.jigsaw && block.id === "minecraft:jigsaw") {
                            output.tag(10, "nbt", () => {
                                output.tag(8, "id", () => output.string("minecraft:jigsaw"));
                                output.tag(9, "pos", () => {
                                    output.byte(3); output.int(3);
                                    output.int(block.pos[0] - min[0]);
                                    output.int(block.pos[1] - min[1]);
                                    output.int(block.pos[2] - min[2]);
                                });
                                output.tag(8, "name", () => output.string(block.jigsaw!.name));
                                output.tag(8, "target", () => output.string(block.jigsaw!.target));
                                output.tag(8, "pool", () => output.string(block.jigsaw!.pool));
                                output.tag(8, "final_state", () => output.string(block.jigsaw!.final_state));
                                output.tag(8, "joint", () => output.string(block.jigsaw!.joint));
                                output.tag(5, "selection_priority", () => output.float(block.jigsaw!.selection_priority));
                                output.tag(5, "placement_priority", () => output.float(block.jigsaw!.placement_priority));
                                output.end();
                            });
                        }
                        if (["minecraft:chest", "minecraft:barrel", "minecraft:decorated_pot"].includes(block.id) && block.chest) {
                            output.tag(10, "nbt", () => {
                                output.tag(8, "id", () => output.string(block.id));
                                output.tag(9, "pos", () => {
                                    output.byte(3); output.int(3);
                                    output.int(block.pos[0] - min[0]);
                                    output.int(block.pos[1] - min[1]);
                                    output.int(block.pos[2] - min[2]);
                                });
                                const chest = block.chest ?? {loot_table: "", loot_table_seed: 0};
                                if (chest.loot_table) output.tag(8, "LootTable", () => output.string(chest.loot_table));
                                if (chest.loot_table_seed) output.tag(4, "LootTableSeed", () => {
                                    const value = BigInt(Math.trunc(chest.loot_table_seed));
                                    for (let shift = 56n; shift >= 0n; shift -= 8n) output.byte(Number((value >> shift) & 0xffn));
                                });
                                output.end();
                            });
                        }
                        output.end();
                    }
                });
            }
            output.end();
        });
        const rawNbt = output.result();
        if (typeof CompressionStream === "undefined") throw new Error("This browser does not support gzip compression.");
        // @ts-ignore
        const compressed = new Blob([rawNbt]).stream().pipeThrough(new CompressionStream("gzip"));
        return new Blob([await new Response(compressed).arrayBuffer()], {type: "application/octet-stream"});
    }

    async download(format: ExportFormat): Promise<void> {
        const url = URL.createObjectURL(await this.export(format));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${this.name}.${format}`;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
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

