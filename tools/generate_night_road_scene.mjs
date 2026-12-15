import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, "asset", "scenes", "night_road");
fs.mkdirSync(outDir, { recursive: true });

const positions = [
  -0.5,-0.5, 0.5,  0.5,-0.5, 0.5,  0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
  -0.5,-0.5,-0.5, -0.5, 0.5,-0.5,  0.5, 0.5,-0.5,  0.5,-0.5,-0.5,
  -0.5, 0.5,-0.5, -0.5, 0.5, 0.5,  0.5, 0.5, 0.5,  0.5, 0.5,-0.5,
  -0.5,-0.5,-0.5,  0.5,-0.5,-0.5,  0.5,-0.5, 0.5, -0.5,-0.5, 0.5,
   0.5,-0.5,-0.5,  0.5, 0.5,-0.5,  0.5, 0.5, 0.5,  0.5,-0.5, 0.5,
  -0.5,-0.5,-0.5, -0.5,-0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5,-0.5,
];
const normals = [
  0,0,1, 0,0,1, 0,0,1, 0,0,1, 0,0,-1,0,0,-1,0,0,-1,0,0,-1,
  0,1,0,0,1,0,0,1,0,0,1,0, 0,-1,0,0,-1,0,0,-1,0,0,-1,0,
  1,0,0,1,0,0,1,0,0,1,0,0, -1,0,0,-1,0,0,-1,0,0,-1,0,0,
];
const texcoords = [
  0,0,1,0,1,1,0,1, 0,0,1,0,1,1,0,1, 0,0,1,0,1,1,0,1,
  0,0,1,0,1,1,0,1, 0,0,1,0,1,1,0,1, 0,0,1,0,1,1,0,1,
];
const indices = [];
for (let f = 0; f < 6; ++f) {
  const b = f * 4;
  indices.push(b,b+1,b+2,b,b+2,b+3);
}

const posBuf = Buffer.from(new Float32Array(positions).buffer);
const normalBuf = Buffer.from(new Float32Array(normals).buffer);
const texcoordBuf = Buffer.from(new Float32Array(texcoords).buffer);
const indexBuf = Buffer.from(new Uint16Array(indices).buffer);
const bin = Buffer.concat([posBuf, normalBuf, texcoordBuf, indexBuf]);
fs.writeFileSync(path.join(outDir, "night_road.bin"), bin);

const materials = [
  mat("Wet asphalt", [0.08,0.095,0.11,1], 0.05, 0.62),
  mat("Concrete", [0.34,0.36,0.38,1], 0.0, 0.88),
  mat("Building", [0.18,0.20,0.23,1], 0.0, 0.82),
  mat("Lamp metal", [0.12,0.13,0.14,1], 0.55, 0.32),
  mat("Warm lamp", [0.8,0.82,0.78,1], 0.0, 0.3, [1.4,1.5,1.35]),
  mat("Road stripe", [0.52,0.50,0.43,1], 0.0, 0.65, [0.04,0.04,0.035]),
  mat("Distant haze card", [0.02,0.025,0.04,1], 0.0, 1.0),
  mat("Window light", [0.28,0.31,0.34,1], 0.0, 0.55, [0.18,0.20,0.22]),
];

function mat(name, baseColorFactor, metallicFactor, roughnessFactor, emissiveFactor) {
  const x = { name, pbrMetallicRoughness: { baseColorFactor, metallicFactor, roughnessFactor } };
  if (emissiveFactor) x.emissiveFactor = emissiveFactor;
  return x;
}

const meshes = materials.map((_, i) => ({
  name: `Cube ${materials[i].name}`,
  primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: i }]
}));

const nodes = [];
const sceneNodes = [];
function cube(name, material, translation, scale, rotation) {
  const node = { name, mesh: material, translation, scale };
  if (rotation) node.rotation = rotation;
  sceneNodes.push(nodes.length);
  nodes.push(node);
}

cube("Wet Road", 0, [0,-0.15,-18], [5.0,0.15,30]);
cube("Left Sidewalk", 1, [-3.1,0.05,-18], [1.2,0.25,30]);
cube("Right Sidewalk", 1, [3.1,0.05,-18], [1.2,0.25,30]);
cube("Road Center Stripe", 5, [0,0.02,-18], [0.07,0.025,30]);

// Keep only the illuminated street lamp associated with the main point light.
const lampX = -3.65;
const lampZ = -3;
cube("Main Lamp Post", 3, [lampX,2.5925,lampZ], [0.10,4.835,0.10]);
cube("Main Lamp Arm", 3, [-3.1125,5.05,lampZ], [0.975,0.08,0.08]);
cube("Main Lamp Shade", 3, [-2.3,5.05,lampZ], [0.65,0.12,0.45]);
cube("Main Lamp Bulb", 4, [-2.3,4.88,lampZ], [0.28,0.10,0.28]);

nodes.push({ name: "Night Road Camera", camera: 0, translation: [0,2.15,9.5] });
sceneNodes.push(nodes.length - 1);

const lights = [
  { name: "Main Soft Lamp", type: "point", color: [0.94,0.97,1.0], intensity: 150, range: 12 },
  { name: "Soft White Sun", type: "directional", color: [0.82,0.88,0.96], intensity: 0.5 },
];
nodes.push({ name: "Main Soft Lamp", translation: [-2.3,4.75,-3], extensions: { KHR_lights_punctual: { light: 0 } } });
sceneNodes.push(nodes.length - 1);
nodes.push({ name: "Soft White Sun", rotation: [-0.35,0.15,0.05,0.92], extensions: { KHR_lights_punctual: { light: 1 } } });
sceneNodes.push(nodes.length - 1);

const gltf = {
  asset: { version: "2.0", generator: "MoerEngine night-road volumetric smoke generator" },
  extensionsUsed: ["KHR_lights_punctual"],
  extensions: { KHR_lights_punctual: { lights } },
  scene: 0,
  scenes: [{ name: "Night Road Volumetric Smoke", nodes: sceneNodes }],
  nodes,
  cameras: [{ name: "Night Road Camera", type: "perspective", perspective: { yfov: 0.88, znear: 0.1, zfar: 120, aspectRatio: 1.7777778 } }],
  meshes,
  materials,
  buffers: [{ uri: "night_road.bin", byteLength: bin.length }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: posBuf.length, target: 34962 },
    { buffer: 0, byteOffset: posBuf.length, byteLength: normalBuf.length, target: 34962 },
    { buffer: 0, byteOffset: posBuf.length + normalBuf.length, byteLength: texcoordBuf.length, target: 34962 },
    { buffer: 0, byteOffset: posBuf.length + normalBuf.length + texcoordBuf.length, byteLength: indexBuf.length, target: 34963 },
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 24, type: "VEC3", min: [-0.5,-0.5,-0.5], max: [0.5,0.5,0.5] },
    { bufferView: 1, componentType: 5126, count: 24, type: "VEC3", min: [-1,-1,-1], max: [1,1,1] },
    { bufferView: 2, componentType: 5126, count: 24, type: "VEC2", min: [0,0], max: [1,1] },
    { bufferView: 3, componentType: 5123, count: 36, type: "SCALAR", min: [0], max: [23] },
  ],
};

fs.writeFileSync(path.join(outDir, "night_road.gltf"), JSON.stringify(gltf, null, 2));
console.log(path.join(outDir, "night_road.gltf"));
