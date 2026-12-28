// 角色是配置，不是写死的图片。
// 新增角色只需在这里加一条：选耳朵类型、配饰和配色，
// Character.vue 的人偶骨骼（头/耳/身/臂/眼/嘴）会自动套用全部动作。
// 以后要换高清绘本图，也是在这里给角色加 parts 图层路径，动作系统不变。
export type EarType = "round" | "long" | "pointy" | "none";
export type Accessory = "scarf" | "bow" | "bell" | "none";
export type Pose =
  | "idle"
  | "wave"
  | "happy"
  | "hug"
  | "sleep"
  | "pat"
  | "kiss"
  | "sad"
  | "stretch"
  | "tea"
  | "read"
  | "dance";

import bearBody from "./art/bear-body.png";
import bearHead from "./art/bear-head.png";
import flowerArm from "./art/flower.png";
import bunnyBody from "./art/bunny-body.png";
import bunnyHead from "./art/bunny-head.png";
import bunnyEars from "./art/ears.png";

// 绘本图层皮肤：[宽度%, 左%, 底%]，坐标以角色容器为准。
// 新角色按 body/head/ears/arm 四个图层出图填进来，动作系统不变；
// 没图层的角色自动退回 SVG 骨骼预览。
export interface CharacterParts {
  body: string;
  head: string;
  ears?: string;
  arm?: string;
  layout: {
    body: [number, number, number];
    head: [number, number, number];
    ears?: [number, number, number];
    arm?: [number, number, number];
  };
}

export interface CharacterDef {
  parts?: CharacterParts;
  poses?: Partial<Record<Pose, string>>;
  id: string;
  name: string;
  ears: EarType;
  accessory: Accessory;
  tail?: boolean;
  beak?: boolean;
  colors: {
    body: string;
    stroke: string;
    belly: string;
    earInner: string;
    accessory: string;
    cheek: string;
  };
}

export const characters: Record<string, CharacterDef> = {
  bear: {
    id: "bear",
    name: "小熊",
    ears: "round",
    accessory: "scarf",
    parts: {
      body: bearBody,
      head: bearHead,
      arm: flowerArm,
      layout: {
        body: [86, 4, 2],
        head: [66, 30, 34],
        arm: [56, 48, 16],
      },
    },
    colors: {
      body: "#e89c50",
      stroke: "#925325",
      belly: "#fff0cd",
      earInner: "#ac6030",
      accessory: "#2f7f86",
      cheek: "#f78a74",
    },
  },
  bunny: {
    id: "bunny",
    name: "小兔",
    ears: "long",
    accessory: "bow",
    parts: {
      body: bunnyBody,
      head: bunnyHead,
      ears: bunnyEars,
      layout: {
        body: [72, 2, 2],
        head: [58, 2, 36],
        ears: [112, 55, -4], // 相对头部图层
      },
    },
    colors: {
      body: "#fff3dd",
      stroke: "#c78560",
      belly: "#fffaf0",
      earInner: "#f0b6a3",
      accessory: "#ea7862",
      cheek: "#f78a74",
    },
  },
  cat: {
    id: "cat",
    name: "小猫",
    ears: "pointy",
    accessory: "bell",
    tail: true,
    colors: {
      body: "#f2b879",
      stroke: "#9a5a2e",
      belly: "#fff3dc",
      earInner: "#f0a6a0",
      accessory: "#d94f4f",
      cheek: "#f78a74",
    },
  },
  fox: {
    id: "fox",
    name: "小狐狸",
    ears: "pointy",
    accessory: "none",
    tail: true,
    colors: {
      body: "#e67e45",
      stroke: "#8f4520",
      belly: "#fff6ea",
      earInner: "#5d3a2a",
      accessory: "#2f7f86",
      cheek: "#f29a7a",
    },
  },
  penguin: {
    id: "penguin",
    name: "小企鹅",
    ears: "none",
    accessory: "scarf",
    beak: true,
    colors: {
      body: "#46538a",
      stroke: "#2b3358",
      belly: "#ffffff",
      earInner: "#46538a",
      accessory: "#ea7862",
      cheek: "#f2a49a",
    },
  },
};

// 当前两个固定身份对应的角色。以后做换装时，
// 把这里换成从账号设置里读到的 character id 即可，组件不用改。
export const characterFor = (
  uid: number,
  animal?: string | null,
  outfit?: string | null,
): CharacterDef => {
  const base =
    (animal && characters[animal]) ||
    (uid === 1 ? characters.bear : characters.bunny);
  const skinName = outfit?.replace("hat-", "");
  const skin = skinName && skins[`${base.id}-${skinName}`];
  if (!skin) return base;
  return { ...base, poses: { ...base.poses, ...skin } as CharacterDef["poses"] };
};

// 姿势图皮肤（绘本水彩风）：art/characters/<角色>-<姿势>.png 自动装配。
// 新角色只需放一套同名姿势图并在上面加一条配置。
const spriteFiles = import.meta.glob<string>("./art/characters/*.png", {
  eager: true,
  import: "default",
});
for (const def of Object.values(characters)) {
  const poses: Partial<Record<Pose, string>> = {};
  for (const [path, url] of Object.entries(spriteFiles)) {
    const m = path.match(/\/([a-z]+)-([a-z]+)\.png$/);
    if (m && m[1] === def.id) poses[m[2] as Pose] = url;
  }
  if (Object.keys(poses).length) def.poses = poses;
}

export const skins: Record<string, Partial<Record<string, string>>> = {};
for (const [path, url] of Object.entries(spriteFiles)) {
  const m = path.match(/\/([a-z]+)-([a-z]+)-([a-z]+)\.png$/);
  if (m) (skins[`${m[1]}-${m[2]}`] ||= {})[m[3]] = url;
}
