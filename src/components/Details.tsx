import {JSX, useEffect, useState} from "react";
import {Area} from "../../public/utilities/Area";
import {ChestData, JigsawData} from "../../public/utilities/utilities";

const defaults: JigsawData = {
    name: "minecraft:empty", target: "minecraft:empty", pool: "minecraft:empty",
    final_state: "minecraft:air", joint: "rollable", selection_priority: 0, placement_priority: 0,
};
const defaultChest: ChestData = {loot_table: "", loot_table_seed: 0};

export function Details(): JSX.Element | null {
    const [area, setArea] = useState<Area | null>(Area.selected);
    const [selectedBlock, setSelectedBlock] = useState(Area.selectedBlock);
    const [, setRevision] = useState(0);
    const [data, setData] = useState<JigsawData>(defaults);
    const [orientation, setOrientation] = useState("north_up");
    const [chestData, setChestData] = useState<ChestData>(defaultChest);
    useEffect(() => Area.subscribe(() => { setArea(Area.selected); setSelectedBlock(Area.selectedBlock); setRevision(value => value + 1); }), []);
    const block = area && selectedBlock?.area === area ? selectedBlock.block : null;
    useEffect(() => {
        setData(block?.jigsaw ? {...block.jigsaw} : defaults);
        setChestData(block?.chest ? {...block.chest} : defaultChest);
        setOrientation(block?.properties.orientation ?? block?.properties.facing ?? "north_up");
    }, [block, Area.sceneRevision]);
    if (!area) return null;
    const update = (key: keyof JigsawData, value: string) => {
        const next = {
            ...data,
            [key]: key === "selection_priority" || key === "placement_priority" ? Number(value) : value,
        } as JigsawData;
        setData(next);
        if (block?.id === "minecraft:jigsaw" && block.jigsaw) area.updateJigsawBlock(block, next, orientation);
    };
    const fields: [keyof JigsawData, string][] = [
        ["name", "Name"], ["target", "Target name"], ["pool", "Target pool"], ["final_state", "Turns into"],
        ["selection_priority", "Selection priority"], ["placement_priority", "Placement priority"],
    ];
    const restoreHistory = (restore: () => boolean) => {
        if (!restore()) return;
        setData(block?.jigsaw ? {...block.jigsaw} : defaults);
        setChestData(block?.chest ? {...block.chest} : defaultChest);
        setOrientation(block?.properties.orientation ?? block?.properties.facing ?? "north_up");
    };
    return <section className="details">
        <div className="details__parameter">
            <span>X: {area.getSize().x / 16}</span><span>Y: {area.getSize().y / 16}</span><span>Z: {area.getSize().z / 16}</span>
        </div>
        {block && <div className="details__jigsaw">
            <strong>{block.id} at {block.pos.join(", ")}</strong>
            {(block.id !== "minecraft:jigsaw" || block.id !== "minecraft:chest") && <div className="details__actions">
                {block.id !== "minecraft:jigsaw" && <button onClick={() => area.convertBlockToJigsaw(block, data)}>Turn into jigsaw block</button>}
                {block.id !== "minecraft:chest" && <button onClick={() => area.convertBlockToChest(block)}>Turn into chest</button>}
                {block.id !== "minecraft:barrel" && <button onClick={() => area.convertBlockToBarrel(block)}>Turn into barrel</button>}
                {block.id !== "minecraft:air" && <button onClick={() => area.convertBlockToAir(block)}>Turn into air</button>}
            </div>}
            {block.id === "minecraft:jigsaw" && block.jigsaw && <>
                <label className="details__field">Orientation
                    <select value={orientation} onFocus={() => area.beginJigsawEdit(block)} onChange={event => {
                        const nextOrientation = event.target.value;
                        setOrientation(nextOrientation);
                        area.updateJigsawBlock(block, data, nextOrientation);
                    }}>
                        {["down_east", "down_north", "down_south", "down_west", "east_up", "north_up", "south_up", "up_east", "up_north", "up_south", "up_west", "west_up"].map(value =>
                            <option key={value} value={value}>{value}</option>)}
                    </select>
                </label>
                {fields.map(([key, label]) => <label className="details__field" key={key}>
                    {label}
                    <input type={typeof data[key] === "number" ? "number" : "text"}
                           value={data[key]} onFocus={() => area.beginJigsawEdit(block)}
                           onChange={event => update(key, event.target.value)}/>
                </label>)}
                <label className="details__field">Joint type
                    <select value={data.joint} onFocus={() => area.beginJigsawEdit(block)}
                            onChange={event => update("joint", event.target.value)}>
                        <option value="rollable">rollable</option><option value="aligned">aligned</option>
                    </select>
                </label>
            </>}
            {["minecraft:chest", "minecraft:barrel", "minecraft:decorated_pot"].includes(block.id) && block.chest && <>
                {block.id !== "minecraft:decorated_pot" && <label className="details__field">Facing
                    <select value={orientation} onFocus={() => area.beginBlockEdit(block)} onChange={event => {
                        const facing = event.target.value;
                        setOrientation(facing);
                        area.updateChestBlock(block, chestData, facing);
                    }}>
                        {(block.id === "minecraft:barrel" ? ["down", "up", "north", "east", "south", "west"] : ["north", "east", "south", "west"]).map(value => <option key={value} value={value}>{value}</option>)}
                    </select>
                </label>}
                <label className="details__field">Loot table
                    <input type="text" value={chestData.loot_table} onFocus={() => area.beginBlockEdit(block)} onChange={event => {
                        const next = {...chestData, loot_table: event.target.value};
                        setChestData(next);
                        area.updateChestBlock(block, next, orientation);
                    }}/>
                </label>
                <label className="details__field">Loot table seed
                    <input type="number" step="1" value={chestData.loot_table_seed} onFocus={() => area.beginBlockEdit(block)} onChange={event => {
                        const next = {...chestData, loot_table_seed: Number(event.target.value)};
                        setChestData(next);
                        area.updateChestBlock(block, next, orientation);
                    }}/>
                </label>
            </>}
            <div className="details__actions">
                <button onClick={() => restoreHistory(() => area.undo())}>Undo</button>
                <button onClick={() => restoreHistory(() => area.redo())}>Redo</button>
            </div>
        </div>}
    </section>;
}
