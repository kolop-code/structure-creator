// @ts-ignore
type NbtValue = string | number | bigint | Uint8Array | number[] | bigint[] | NbtValue[] | NbtCompound;
// @ts-ignore
type NbtCompound = Record<string, NbtValue>;

export interface SceneBlock {
  id: string;
  pos: [number, number, number];
  properties: Record<string, string>;
  jigsaw?: JigsawData;
  chest?: ChestData;
}

export interface ChestData {
  loot_table: string;
  loot_table_seed: number;
}

export interface JigsawData {
  name: string;
  target: string;
  pool: string;
  final_state: string;
  joint: "rollable" | "aligned";
  selection_priority: number;
  placement_priority: number;
}

class NbtReader {
  private offset = 0;
  private readonly view: DataView;
  private readonly decoder = new TextDecoder();

  constructor(private readonly bytes: Uint8Array) {
  
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  readRoot(): NbtCompound {
    const type = this.readUint8();
    if (type !== 10) throw new Error('NBT root tag must be a compound.');
    this.readString();
    return this.readPayload(10) as NbtCompound;
  }

  private ensure(size: number): void {
    if (this.offset + size > this.bytes.length) throw new Error('Unexpected end of NBT data.');
  }

  private readUint8(): number {
    this.ensure(1);
    return this.bytes[this.offset++];
  }

  private readInt8(): number {
    this.ensure(1);
    return this.view.getInt8(this.offset++);
  }

  private readInt16(): number {
    this.ensure(2);
    const value = this.view.getInt16(this.offset);
    this.offset += 2;
    return value;
  }

  private readUint16(): number {
    this.ensure(2);
    const value = this.view.getUint16(this.offset);
    this.offset += 2;
    return value;
  }

  private readInt32(): number {
    this.ensure(4);
    const value = this.view.getInt32(this.offset);
    this.offset += 4;
    return value;
  }

  private readFloat32(): number {
    this.ensure(4);
    const value = this.view.getFloat32(this.offset);
    this.offset += 4;
    return value;
  }

  private readFloat64(): number {
    this.ensure(8);
    const value = this.view.getFloat64(this.offset);
    this.offset += 8;
    return value;
  }

  private readInt64(): bigint {
    this.ensure(8);
    const value = this.view.getBigInt64(this.offset);
    this.offset += 8;
    return value;
  }

  private readString(): string {
    const length = this.readUint16();
    this.ensure(length);
    const value = this.decoder.decode(this.bytes.subarray(this.offset, this.offset + length));
    this.offset += length;
    return value;
  }

  private readPayload(type: number): NbtValue {
    switch (type) {
      case 1: return this.readInt8();
      case 2: return this.readInt16();
      case 3: return this.readInt32();
      case 4: return this.readInt64();
      case 5: return this.readFloat32();
      case 6: return this.readFloat64();
      case 7: {
        const length = this.readInt32();
        if (length < 0) throw new Error('Invalid NBT byte array length.');
        this.ensure(length);
        const value = this.bytes.slice(this.offset, this.offset + length);
        this.offset += length;
        return value;
      }
      case 8: return this.readString();
      case 9: {
        const childType = this.readUint8();
        const length = this.readInt32();
        if (length < 0) throw new Error('Invalid NBT list length.');
        return Array.from({ length }, () => this.readPayload(childType));
      }
      case 10: {
        const value: NbtCompound = {};
        while (true) {
          const childType = this.readUint8();
          if (childType === 0) return value;
          const name = this.readString();
          value[name] = this.readPayload(childType);
        }
      }
      case 11: {
        const length = this.readInt32();
        if (length < 0) throw new Error('Invalid NBT int array length.');
        return Array.from({ length }, () => this.readInt32());
      }
      case 12: {
        const length = this.readInt32();
        if (length < 0) throw new Error('Invalid NBT long array length.');
        return Array.from({ length }, () => this.readInt64());
      }
      default: throw new Error(`Unsupported NBT tag type: ${type}`);
    }
  }
}

function asCompound(value: NbtValue | undefined): NbtCompound | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)
    ? value as NbtCompound
    : undefined;
}

function asNumber(value: NbtValue | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function asString(value: NbtValue | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function stateProperties(state: NbtCompound | undefined): Record<string, string> {
  const properties = asCompound(state?.Properties) ?? asCompound(state?.properties);
  if (!properties) return {};
  return Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, String(value)]));
}

function blockId(state: NbtCompound | undefined): string | undefined {
  // Structure NBT palettes commonly use `Name`; some exporters use `id`.
  return asString(state?.Name) ?? asString(state?.name) ?? asString(state?.id);
}

function parsePaletteState(value: string): { id: string; properties: Record<string, string> } {
  const separator = value.indexOf('[');
  if (separator < 0 || !value.endsWith(']')) return { id: value, properties: {} };
  const properties = Object.fromEntries(value.slice(separator + 1, -1).split(',').filter(Boolean).map((property) => {
    const equals = property.indexOf('=');
    return equals < 0 ? [property, ''] : [property.slice(0, equals), property.slice(equals + 1)];
  }));
  return { id: value.slice(0, separator), properties };
}

function parseJigsawData(value: NbtCompound | undefined): JigsawData | undefined {
  if (!value) return undefined;
  return {
    name: asString(value.name) ?? 'minecraft:empty',
    target: asString(value.target) ?? 'minecraft:empty',
    pool: asString(value.pool) ?? 'minecraft:empty',
    final_state: asString(value.final_state) ?? 'minecraft:air',
    joint: asString(value.joint) === 'aligned' ? 'aligned' : 'rollable',
    selection_priority: asNumber(value.selection_priority) ?? 0,
    placement_priority: asNumber(value.placement_priority) ?? 0,
  };
}

function parseChestData(value: NbtCompound | undefined): ChestData | undefined {
  if (!value) return undefined;
  return {
    loot_table: asString(value.LootTable) ?? asString(value.loot_table) ?? '',
    loot_table_seed: asNumber(value.LootTableSeed) ?? asNumber(value.loot_table_seed) ?? 0,
  };
}

function addSchematicBlockEntities(root: NbtCompound, blocks: SceneBlock[]): void {
  const entries = root.BlockEntities ?? root.TileEntities;
  if (!Array.isArray(entries)) return;
  const byPosition = new Map(blocks.map(block => [block.pos.join(','), block]));
  for (const rawEntry of entries) {
    const entry = asCompound(rawEntry);
    const pos = entry?.Pos ?? entry?.pos;
    const id = asString(entry?.Id) ?? asString(entry?.id);
    if (!Array.isArray(pos) || pos.length < 3 || (id !== 'minecraft:jigsaw' && !['minecraft:chest', 'minecraft:barrel', 'minecraft:decorated_pot'].includes(id ?? ''))) continue;
    const block = byPosition.get(`${Number(pos[0])},${Number(pos[1])},${Number(pos[2])}`);
    const data = asCompound(entry?.Data) ?? entry;
    if (block?.id === 'minecraft:jigsaw') block.jigsaw = parseJigsawData(data);
    if (block && ['minecraft:chest', 'minecraft:barrel', 'minecraft:decorated_pot'].includes(block.id)) block.chest = parseChestData(data);
  }
}

function decodeVarints(bytes: Uint8Array): number[] {
  const values: number[] = [];
  let value = 0;
  let shift = 0;
  for (const byte of bytes) {
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      values.push(value >>> 0);
      value = 0;
      shift = 0;
    } else {
      shift += 7;
      if (shift > 28) throw new Error('Invalid block palette varint.');
    }
  }
  if (shift !== 0) throw new Error('Incomplete block palette varint data.');
  return values;
}

function loadSpongeSchematic(root: NbtCompound): SceneBlock[] {
  const width = asNumber(root.Width);
  const height = asNumber(root.Height);
  const length = asNumber(root.Length);
  if (width === undefined || height === undefined || length === undefined) {
    throw new Error('Schematic is missing its dimensions.');
  }
  const volume = width * height * length;
  const palette = asCompound(root.Palette) ?? asCompound(asCompound(root.Blocks)?.Palette);
  const blockData = root.BlockData ?? asCompound(root.Blocks)?.Data;

  if (palette && blockData instanceof Uint8Array) {
    const paletteByIndex = new Map<number, string>();
    for (const [id, index] of Object.entries(palette)) {
      if (typeof index === 'number') paletteByIndex.set(index, id);
    }
    const indices = decodeVarints(blockData);
    if (indices.length < volume) throw new Error('Schematic block data is shorter than its dimensions.');
    const blocks: SceneBlock[] = [];
    for (let index = 0; index < volume; index++) {
      const state = paletteByIndex.get(indices[index]);
      if (!state) throw new Error(`Schematic uses unknown palette index ${indices[index]}.`);
      const { id, properties } = parsePaletteState(state);
      if (id === 'minecraft:air' || id === 'minecraft:cave_air' || id === 'minecraft:void_air' || id === 'air') continue;
      const x = index % width;
      const z = Math.floor(index / width) % length;
      const y = Math.floor(index / (width * length));
      blocks.push({ id, pos: [x, y, z], properties });
    }
    addSchematicBlockEntities(root, blocks);
    return blocks;
  }

  // Legacy Sponge schematic data stores numeric block IDs and metadata separately.
  const ids = root.Blocks;
  const metadata = root.Data;
  if (!(ids instanceof Uint8Array) || !(metadata instanceof Uint8Array)) {
    throw new Error('Unsupported schematic: expected a Sponge palette or legacy Blocks/Data arrays.');
  }
  const addBlocks = root.AddBlocks instanceof Uint8Array ? root.AddBlocks : undefined;
  const blocks: SceneBlock[] = [];
  for (let index = 0; index < Math.min(volume, ids.length); index++) {
    let id = ids[index];
    if (addBlocks) {
      const extra = addBlocks[Math.floor(index / 2)] ?? 0;
      id |= (index & 1) === 0 ? (extra & 0x0f) << 8 : (extra & 0xf0) << 4;
    }
    const x = index % width;
    const z = Math.floor(index / width) % length;
    const y = Math.floor(index / (width * length));
    blocks.push({ id: `legacy:${id}`, pos: [x, y, z], properties: { data: String(metadata[index]) } });
  }
  addSchematicBlockEntities(root, blocks);
  return blocks;
}

function loadStructureNbt(root: NbtCompound): SceneBlock[] {
  const palette = (Array.isArray(root.palette) ? root.palette : Array.isArray(root.Palette) ? root.Palette : undefined) as NbtValue[] | undefined;
  const blockEntries = root.blocks;
  if (!palette || !Array.isArray(blockEntries)) throw new Error('Unsupported NBT structure: expected palette and blocks lists.');

  const states = palette.map((entry) => asCompound(entry));
  const blocks: SceneBlock[] = [];
  for (const entry of blockEntries) {
    const block = asCompound(entry);
    if (!block) continue;
    const pos = block.pos;
    const stateIndex = asNumber(block.state);
    if (!Array.isArray(pos) || pos.length < 3 || stateIndex === undefined) continue;
    const state = states[stateIndex];
    const id = blockId(state);
    if (!id) throw new Error(`Structure uses invalid palette state ${stateIndex}.`);
    const blockNbt = asCompound(block.nbt) ?? asCompound(block.NBT);
    const jigsaw = id === 'minecraft:jigsaw' ? parseJigsawData(blockNbt) : undefined;
    const chest = ['minecraft:chest', 'minecraft:barrel', 'minecraft:decorated_pot'].includes(id) ? parseChestData(blockNbt) : undefined;
    blocks.push({
      id,
      pos: [Number(pos[0]), Number(pos[1]), Number(pos[2])],
      properties: stateProperties(state),
      ...(jigsaw ? {jigsaw} : {}),
      ...(['minecraft:chest', 'minecraft:barrel', 'minecraft:decorated_pot'].includes(id) ? {chest: chest ?? {loot_table: '', loot_table_seed: 0}} : {}),
    });
  }
  return blocks;
}

async function getBytes(source: Blob | ArrayBuffer | Uint8Array | string): Promise<Uint8Array> {
  let bytes: Uint8Array;
  if (typeof source === 'string') {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Could not load structure (${response.status} ${response.statusText}).`);
    bytes = new Uint8Array(await response.arrayBuffer());
  } else if (source instanceof Uint8Array) {
    bytes = source;
  } else if (source instanceof ArrayBuffer) {
    bytes = new Uint8Array(source);
  } else {
    bytes = new Uint8Array(await source.arrayBuffer());
  }

  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser does not support gzip decompression.');
    // @ts-ignore
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return bytes;
}

/** Loads a gzip-compressed or raw Sponge .schem / Minecraft structure .nbt file. */
export async function loadScene(source: Blob | ArrayBuffer | Uint8Array | string): Promise<SceneBlock[]> {
  let root = new NbtReader(await getBytes(source)).readRoot();
  // WorldEdit Sponge schematics wrap their actual data in a `Schematic` compound.
  const schematic = asCompound(root.Schematic);
  if (schematic) root = schematic;
  if (root.Palette !== undefined || root.BlockData !== undefined || root.Blocks !== undefined && root.Width !== undefined) {
    return loadSpongeSchematic(root);
  }
  return loadStructureNbt(root);
}
