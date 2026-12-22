import {JSX, useEffect, useRef} from "react";
import {createScene, getThree} from "block-model-renderer";
import {getMinecraftAssets} from "../../public/utilities/minecraftRenderer";
import {loadScene} from "../../public/utilities/utilities";
import {Area, BLOCK_SCALE} from "../../public/utilities/Area";

type SceneViewerProps = {
    file?: File;
};

export function SceneViewer({file}: SceneViewerProps):JSX.Element {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        let animationFrame = 0;
        let renderer: InstanceType<Awaited<ReturnType<typeof getThree>>["WebGLRenderer"]> | null = null;
        let sceneHandle: any = null;
        let unsubscribeArea: (() => void) | undefined;
        let disposed = false;
        const pressedKeys = new Set<string>();
        let rotating = false;
        let activeResize: { area: Area; kind: "corner" | "face"; index: number; plane: any } | null = null;
        let lastPointerX = 0;
        let lastPointerY = 0;
        let lastFrameTime = 0;
        const movementSpeed = 200;
        const mouseSensitivity = 0.003;

        Area.resetCounter();

        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target;
            if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select"))) {
                return;
            }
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
            if (key === "delete") {
                event.preventDefault();
                if (!event.repeat && Area.selected) {
                    Area.selected.remove();
                    activeResize = null;
                }
                return;
            }
            const movementKey = event.code.startsWith("Key")
                ? event.code.slice(3).toLowerCase()
                : key;
            if (["w", "a", "s", "d", "e", "q", "shift"].includes(movementKey)) {
                if (key !== "shift") event.preventDefault();
                pressedKeys.add(movementKey);
            }
        };
        const onKeyUp = (event: KeyboardEvent) => {
            const key = event.key.toLowerCase();
            const movementKey = event.code.startsWith("Key") ? event.code.slice(3).toLowerCase() : key;
            pressedKeys.delete(movementKey);
        };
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
            const syncCameraAngles = () => {
                const direction = camera.getWorldDirection(new THREE.Vector3());
                yaw = Math.atan2(-direction.x, -direction.z);
                pitch = Math.asin(direction.y);
            };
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
                    const area = Area.pickArea(raycaster);
                    Area.select(area);
                    const pickedBlock = area ? Area.pickBlock(raycaster) : null;
                    Area.selectBlock(pickedBlock?.area ?? null, pickedBlock?.block ?? null);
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
                    const right = new THREE.Vector3().crossVectors(forward, camera.up).normalize();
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
                syncCameraAngles();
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
                const loadedEditableBlock = decoded.find(block => block.id === "minecraft:jigsaw" || block.id === "minecraft:chest");
                if (loadedEditableBlock) {
                    const owner = Area.areas.find(area => area.blocks.some(block => block.pos.join(",") === loadedEditableBlock.pos.join(",")));
                    const block = owner?.blocks.find(candidate => candidate.pos.join(",") === loadedEditableBlock.pos.join(","));
                    if (owner && block) {
                        Area.select(owner);
                        Area.selectBlock(owner, block);
                    }
                }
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
            sceneHandle = await createScene(assets, Area.getSceneBlocks(), {
                // Large WorldEdit schematics do not need a full-world lighting solve.
                // lighting: "none",
                optimize: true,
            });

            // Add Minecraft models to Three.js scene
            if (sceneHandle) scene.add(sceneHandle.group);
            renderer?.render(scene, camera);

            let renderedRevision = Area.sceneRevision;
            let renderToken = 0;
            unsubscribeArea = Area.subscribe(() => {
                if (Area.sceneRevision === renderedRevision) return;
                renderedRevision = Area.sceneRevision;
                const token = ++renderToken;
                void createScene(assets, Area.getSceneBlocks(), {optimize: true}).then(nextHandle => {
                    if (disposed || token !== renderToken) {
                        nextHandle?.dispose();
                        return;
                    }
                    sceneHandle?.dispose();
                    sceneHandle = nextHandle;
                    if (sceneHandle) scene.add(sceneHandle.group);
                }).catch(error => console.error("Could not update rendered structure", error));
            });

            return () => {
                resizeObserver.disconnect();
                unsubscribeArea?.();
                sceneHandle?.dispose();
                sceneHandle = null;
            };
        }

        let cleanup: (() => void) | undefined;

        window.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("keyup", onKeyUp, true);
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
            console.error(`Could not render ${file?.name ?? "empty scene"}`, error);
        });

        return () => {
            disposed = true;
            cancelAnimationFrame(animationFrame);
            cleanup?.();
            unsubscribeArea?.();
            sceneHandle?.dispose();
            Area.clear();
            renderer?.dispose();
            window.removeEventListener("keydown", onKeyDown, true);
            window.removeEventListener("keyup", onKeyUp, true);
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
