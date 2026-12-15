#include "core/common/Bindless.hlsl"
#include "core/common/Common.hlsl"
BINDLESS_BINDINGS(3, 2, 4, 5)
#include "pipelines/RasterCommon.hlsli"
#include "pipelines/raster/deferred/lighting/shadows/CSM.hlsli"
#include "shared/raster/ShaderParameters.h"

[[vk::binding(0, 0)]] ConstantBuffer<Moer::LightingData> lighting_data;
[[vk::push_constant]] ConstantBuffer<Moer::VolumetricFogPipelineBindlessParam> param;

float InterleavedGradientNoise(float2 pixel, uint frame_index) {
    float3 magic = float3(0.06711056, 0.00583715, 52.9829189);
    return frac(magic.z * frac(dot(pixel + float(frame_index & 7u) * 17.0, magic.xy)));
}

float HenyeyGreenstein(float cos_theta, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * cos_theta, 1e-3), 1.5));
}

float SmokeDensity(float3 world_pos) {
    float3 p = world_pos * float3(0.45, 0.18, 0.45);
    float low_frequency = sin(p.x + sin(p.z * 0.7)) * sin(p.z - p.y * 0.8);
    float detail = sin(p.x * 2.3 - p.z * 1.7 + p.y) * 0.25;
    return saturate(0.62 + low_frequency * 0.28 + detail);
}

float SampleDirectionalVisibility(float3 world_pos) {
    if (
        lighting_data.shadow_map_mode != Moer::EShadowMapMode::CSM
        && lighting_data.shadow_map_mode != Moer::EShadowMapMode::CSM_AUTO
    ) {
        return 1.0;
    }

    float view_z;
    int cascade_index = get_cascade_index(lighting_data, world_pos, view_z);
    if (cascade_index < 0) {
        return 1.0;
    }

    float4 shadow_clip = mul(lighting_data.world2shadow_clip[cascade_index], float4(world_pos, 1.0));
    float3 shadow_ndc = shadow_clip.xyz / shadow_clip.w;
    float2 shadow_uv = float2(shadow_ndc.x * 0.5 + 0.5, 1.0 - (shadow_ndc.y * 0.5 + 0.5));
    if (
        any(shadow_uv < 0.0)
        || any(shadow_uv > 1.0)
        || shadow_ndc.z < 0.0
        || shadow_ndc.z > 1.0
    ) {
        return 1.0;
    }

    float occluder_depth =
        TextureHandle(lighting_data.cascade_shadow_map[cascade_index]).Sample2D<float>(shadow_uv);
    return occluder_depth > shadow_ndc.z + SHADOW_BIAS * 2.0 ? 0.0 : 1.0;
}

float4 main(float2 uv : TEXCOORD0, float4 sv_position : SV_POSITION) : SV_TARGET {
    float3 source_color = TextureHandle(param.input_color_tex).Sample2D<float3>(uv);
    if (param.density <= 0.0 || param.sample_count == 0) {
        return float4(source_color, 1.0);
    }

    float depth = TextureHandle(param.depth_tex).Sample2D<float>(uv);
    float3 surface_pos = WorldPosFromDepth(depth, uv, lighting_data.clip2world);
    float3 ray_delta = surface_pos - lighting_data.camera_position;
    float surface_distance = length(ray_delta);

    float3 far_world = WorldPosFromDepth(0.0, uv, lighting_data.clip2world);
    float3 ray_direction = normalize(depth < 1e-6 ? far_world - lighting_data.camera_position : ray_delta);
    float ray_length = depth < 1e-6 ? param.max_distance : min(surface_distance, param.max_distance);
    if (ray_length <= 1e-4) {
        return float4(source_color, 1.0);
    }

    float jitter = InterleavedGradientNoise(sv_position.xy, param.frame_index);
    float transmittance = 1.0;
    float3 in_scattering = 0.0;
    float phase =
        HenyeyGreenstein(dot(ray_direction, normalize(lighting_data.main_light_direction)), param.anisotropy);

    [loop]
    for (uint i = 0; i < param.sample_count; ++i) {
        float slice0 = (float(i) + jitter) / float(param.sample_count);
        float slice1 = (float(i) + 1.0 + jitter) / float(param.sample_count);
        float t0 = ray_length * slice0 * slice0;
        float t1 = ray_length * min(slice1 * slice1, 1.0);
        float step_length = max(t1 - t0, 0.0);
        float3 sample_pos = lighting_data.camera_position + ray_direction * (0.5 * (t0 + t1));

        float height_density = exp(-max(sample_pos.y - param.height_offset, 0.0) * param.height_falloff);
        float medium_density = height_density * SmokeDensity(sample_pos);
        float sigma_t = param.density * medium_density * param.extinction_scale;
        float step_transmittance = exp(-sigma_t * step_length);
        float visibility = SampleDirectionalVisibility(sample_pos);
        float3 incident = param.light_color * visibility * phase;

        if (param.point_light_enabled != 0) {
            float3 local = sample_pos - param.point_light_position;
            float down_distance = -local.y;
            float cone_radius = max(down_distance * 0.43, 0.01);
            float radial_distance = length(local.xz);
            float cone_edge = 1.0 - smoothstep(cone_radius * 0.62, cone_radius, radial_distance);
            float near_fade = smoothstep(0.45, 1.4, down_distance);
            float far_fade =
                1.0 - smoothstep(param.point_light_radius * 0.58, param.point_light_radius * 0.9, down_distance);
            float spot_volume = cone_edge * near_fade * far_fade;
            float spot_phase = HenyeyGreenstein(
                dot(-ray_direction, normalize(local)),
                param.anisotropy
            );
            incident += param.point_light_color * spot_volume * spot_phase * 0.35;
        }

        incident *= param.scattering_intensity * medium_density;
        in_scattering += transmittance * incident * (1.0 - step_transmittance);
        transmittance *= step_transmittance;
        if (transmittance < 0.01) {
            break;
        }
    }

    return float4(source_color * transmittance + in_scattering, 1.0);
}
