# MoerEngine 实时体积雾

在 [NJUCG/MoerEngine 的 a4e29e5b](https://github.com/NJUCG/MoerEngine/commit/a4e29e5b5189b3fac53278ad03083f75f83799ca) 上实现的图形学课程项目。主要改动在 [C++ 渲染通道](../source/runtime/render/renderer/raster/VolumetricFogPass.h)、[HLSL 像素着色器](../shaders/pipelines/raster/deferred/env_and_atmo/VolumetricFog.frag.hlsl)、[渲染顺序](../source/runtime/render/renderer/raster/RasterRenderer.cpp) 和 [ImGui 参数面板](../source/editor/raster_ui/RasterUI.cpp)。

![体积雾开启与关闭的画面对照](volumetric-fog-comparison.png)

图为原实验报告中较早版本的场景。当前演示场景保留道路、人行道和一盏路灯，场景脚本已按最终 glTF 中的布局校正。

## 1. 运行夜路场景

按[构建手册](BUILD.md)准备引擎依赖。使用 Node.js 22 或更高版本，在 PowerShell 中执行以下命令。

```powershell
git clone --branch volumetric-fog --single-branch --recurse-submodules --shallow-submodules https://github.com/Qyanger/MoerEngine.git
cd MoerEngine
node tools/generate_night_road_scene.mjs
if (!(Test-Path MoerEngine.toml)) { Copy-Item template.MoerEngine.toml MoerEngine.toml }
```

在根目录 `MoerEngine.toml` 的对应小节修改两个已有配置项，保留其他设置。

```toml
[engine.render]
default_render_method = "Raster"

[engine.scene]
scene_path = './asset/scenes/night_road/night_road.gltf'
```

按上游[构建说明](../README.md)编译并启动编辑器。在 Raster Settings 切换 Enable Volumetric Fog，对照相同视角下的路灯光束、远处路面和天空。调整采样数与散射强度时无需重新加载场景。

## 2. 屏幕空间光线步进

当前实现采用**基于场景深度重建世界坐标的屏幕空间 Ray Marching**。

它会对屏幕中的每个像素发射一条从相机出发的视线，在视线范围内进行多次采样，并累计雾介质对光线的散射和吸收。该过程每帧执行，因此相机移动和参数修改都会实时反映在画面中。

需要明确：

- 当前版本实现了实时 Ray Marching；
- 当前版本没有实现独立的 3D froxel/voxel 体积纹理；
- 路灯的局部体积光范围由 shader 中的软边锥形区域描述；
- 点光源仍负责场景表面的实际直接光照。

## 3. 渲染管线接入位置

体积雾 Pass 位于延迟光照和环境光遮蔽之间：

```text
Geometry Pass
    -> Lighting Pass
    -> Skybox Pass
    -> Volumetric Fog Pass
    -> AO Pass
    -> AA / Bloom / Tonemapping
```

这样安排有两个原因：

1. 体积雾需要读取已经完成的场景光照颜色；
2. 体积雾输出仍然可以继续经过 AO、抗锯齿、Bloom 和 Tonemapping 等后处理。

相关接入代码：

- `source/runtime/render/renderer/raster/RasterRenderer.cpp`
- `source/runtime/render/renderer/raster/RasterRenderer.h`
- `source/runtime/render/renderer/raster/RasterTextures.h`

新增的 HDR 中间纹理为 `volumetric_fog_output`，格式为 `PF_R16G16B16A16_SFLOAT`。

## 4. C++ Pass 实现

核心 C++ Pass 位于：

```text
source/runtime/render/renderer/raster/VolumetricFogPass.h
```

`VolumetricFogPass` 的职责包括：

1. 创建全屏 Raster Pipeline；
2. 从当前场景读取主平行光和主点光源；
3. 从 `RasterConfig` 读取体积雾参数；
4. 绑定场景光照结果、深度纹理和共享光照数据；
5. 绘制全屏三角形并输出体积雾合成结果。

当 `volumetric_fog_enabled` 为 `false` 时，Pass 会直接返回输入图像，不执行额外绘制。

## 5. Shader Ray Marching 流程

核心 shader 位于：

```text
shaders/pipelines/raster/deferred/env_and_atmo/VolumetricFog.frag.hlsl
```

### 5.1 重建视线

Shader 首先读取当前像素的深度，并通过 `clip2world` 矩阵重建世界坐标：

```hlsl
float3 surface_pos = WorldPosFromDepth(depth, uv, lighting_data.clip2world);
float3 ray_direction = normalize(surface_pos - lighting_data.camera_position);
```

天空像素使用远平面世界坐标确定视线方向。

### 5.2 非线性步进

采样位置使用平方分布：

```hlsl
float t = ray_length * slice * slice;
```

这样可以让靠近相机的区域获得更密集的采样，减少近景分层，同时控制总采样数。

默认每条视线最多采样 80 次，可在 UI 中设置为 8 至 96 次。累计透射率低于 0.01 时提前退出循环。

### 5.3 雾密度

介质密度由高度衰减和程序化噪声共同决定：

```text
medium_density = height_density * SmokeDensity(world_position)
```

高度衰减用于控制雾主要集中在靠近地面的区域；程序化正弦噪声用于打破完全均匀的雾层。

### 5.4 光学吸收

每一步使用 Beer-Lambert 定律计算透射率：

```text
T_step = exp(-sigma_t * step_length)
```

其中 `sigma_t` 由雾密度和消光强度决定。随着 Ray Marching 继续，整体透射率逐渐降低。

### 5.5 相位函数

使用 Henyey-Greenstein 相位函数近似光在介质中的方向性散射：

```text
P(cos(theta), g) =
    (1 - g^2) /
    (4 * PI * (1 + g^2 - 2g cos(theta))^(3/2))
```

`anisotropy` 参数控制散射方向性：

- `0`：近似各向同性；
- 正值：更明显的前向散射；
- 负值：更明显的后向散射。

### 5.6 光照贡献

当前支持两类散射光源：

- 主平行光：使用 CSM 阴影测试决定采样点是否被遮挡；
- 主点光源：使用一个软边、截断的向下锥形范围描述路灯下的局部体积光。

点光源局部范围在接近灯头和接近地面时都会平滑衰减，避免产生明显的球形亮区。

### 5.7 最终合成

Ray Marching 过程中累计入射散射光，并使用最终透射率合成原场景颜色：

```text
final_color = source_color * transmittance + in_scattering
```

## 6. 抗条带处理

固定采样位置容易形成明显的分层和条带。当前实现使用基于像素位置和帧序号的交错梯度噪声，对每条视线的起始位置进行抖动：

```hlsl
float jitter = InterleavedGradientNoise(sv_position.xy, frame_index);
```

这会将规则条带转化为较难察觉的细粒度噪声。

## 7. 参数与 UI

参数定义位于：

```text
source/runtime/render/renderer/raster/RasterConfig.h
```

UI 位于：

```text
source/editor/raster_ui/RasterUI.cpp
```

`Raster Settings` 顶层提供：

- `Enable Volumetric Fog`：启用或关闭体积雾；
- `Volumetric Scattering Intensity`：实时调节散射强度；
- `Scattering: Low`：设置散射强度为 `1.5`；
- `Scattering: Medium`：设置散射强度为 `5.0`；
- `Scattering: High`：设置散射强度为 `10.0`。

展开 `Volumetric Fog` 面板后还可调节：

| 参数 | 作用 |
|---|---|
| Fog Density | 雾介质的基础密度 |
| Scattering Intensity | 光线在雾中的散射亮度 |
| Extinction Scale | 雾对背景光的吸收强度 |
| Anisotropy | 散射方向性 |
| Height Falloff | 随高度增加的密度衰减速度 |
| Height Offset | 高度衰减的起始位置 |
| Max Distance | 最大 Ray Marching 距离 |
| Ray March Samples | 每像素采样次数 |

参数会在每帧传入 `VolumetricFogPass`，因此修改后无需重新加载场景。

## 8. 演示场景

场景生成脚本位于：

```text
tools/generate_night_road_scene.mjs
```

生成文件位于：

```text
asset/scenes/night_road/night_road.gltf
asset/scenes/night_road/night_road.bin
```

当前场景经过精简，仅包含：

- `Wet Road`
- `Left Sidewalk`
- `Right Sidewalk`
- `Road Center Stripe`
- `Main Lamp Post`
- `Main Lamp Arm`
- `Main Lamp Shade`
- `Main Lamp Bulb`
- 相机、主点光源和基础平行光

其他不发光路灯、建筑、墙体、窗光和额外反射条均已删除。

## 9. 当前实现的限制

当前方案适合作为屏幕空间实时体积散射演示，但仍有以下限制：

1. 未使用独立的 3D froxel/voxel 体积纹理；
2. 计算量与屏幕分辨率和每像素采样数直接相关；
3. 点光源的体积范围是 shader 中定义的软锥形近似，并非通用 Spot Light 组件；
4. 程序化密度噪声是静态的，尚未加入风场或时间动画；
5. 当前仅针对主点光源和主平行光计算体积散射。

后续如需扩展为更接近 UE5 的体积雾系统，可以增加相机对齐的 3D froxel 网格，将密度和光源贡献注入体积纹理，再沿视线方向进行积分与时域重投影。
