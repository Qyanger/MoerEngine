#pragma once

#include "scene/camera/Camera.h"
#include "shader/ShaderPipeline.h"
#include "shaderheaders/shared/raster/post_process/ShaderParameters.h"

#include "RasterConfig.h"
#include "RasterResource.h"
#include "RasterTool.h"

namespace Moer::Render::Raster {

class VolumetricFogPipeline : public RasterPipeline {
public:
    DEFINE_RASTER_PIPELINE_CLASS(VolumetricFogPipeline);
    DEFINE_SHADER_BUFFER(lighting_data);
    DEFINE_SHADER_BINDLESS_ARRAY(bdls);
    DEFINE_SHADER_CONSTANT_STRUCT(VolumetricFogPipelineBindlessParam, param);
    DEFINE_SHADER_ARGS(lighting_data, bdls, param);
};

class VolumetricFogPass {
public:
    VolumetricFogPass(RasterContext& context) {
        GfxPsoCreateInfo pso_full_screen_info(
            RHIRasterizeInfo::Preset(),
            {},
            {RHIColorAttachmentInfo::Preset(context.textures.volumetric_fog_output.tex->GetFormat())}
        );

        pipeline = context.manager.Raster()
                       .Vertex("core/utils/FullScreenQuad.hlsl")
                       .Pixel("pipelines/raster/deferred/env_and_atmo/VolumetricFog.frag.hlsl")
                       .Build<VolumetricFogPipeline>(std::move(pso_full_screen_info));
    }

    TextureWithHandle Process(
        RasterContext&      context,
        const RasterConfig& ui_config,
        const Camera&       camera,
        uint64              frame_index,
        TextureWithHandle   input_image
    ) {
        if (!ui_config.volumetric_fog_enabled) {
            return input_image;
        }

        VolumetricFogPipelineBindlessParam param{};
        const auto light_entity = context.scene.GetMainDirectionalLightEntity();
        if (light_entity != entt::null) {
            const auto& light = context.scene.GetMainDirectionalLight();
            param.light_color = light.color * light.intensity;
        }
        const auto point_light_entity = context.scene.GetMainPointLightEntity();
        if (point_light_entity != entt::null) {
            const auto& point_light      = context.scene.GetMainPointLight();
            param.point_light_position   = point_light.d_position;
            param.point_light_color      = point_light.color * point_light.intensity;
            param.point_light_radius     = 5.4f;
            param.point_light_enabled    = 1;
        }

        param.density              = ui_config.volumetric_fog_density;
        param.scattering_intensity = ui_config.volumetric_fog_scattering_intensity;
        param.extinction_scale     = ui_config.volumetric_fog_extinction_scale;
        param.anisotropy           = ui_config.volumetric_fog_anisotropy;
        param.height_falloff       = ui_config.volumetric_fog_height_falloff;
        param.height_offset        = ui_config.volumetric_fog_height_offset;
        param.max_distance         = ui_config.volumetric_fog_max_distance;
        param.sample_count         = static_cast<uint>(ui_config.volumetric_fog_sample_count);
        param.frame_index          = static_cast<uint>(frame_index);
        param.input_color_tex      = input_image.hdl;
        param.depth_tex            = context.textures.depth_nearest_sampler.hdl;

        context.cmd_list.Gfx(pipeline, context.lighting_data_buffer.buf, context.bdls, param)
            .Draw(
                "Volumetric Fog Pass",
                context.textures.volumetric_fog_output.GetRect2D(),
                std::move(RasterTool::GetFullScreenDrawDatas()),
                ColorAttachment(context.textures.volumetric_fog_output.tex)
            );

        return context.textures.volumetric_fog_output;
    }

private:
    VolumetricFogPipeline pipeline;
};

} // namespace Moer::Render::Raster
