#pragma once
#include <array>
#include <vector>
#include <cmath>
#include <cstdint>
#include <DirectXMath.h>
#include "../Math.h"
#include "Texture.h"
#include "AnchorType.h"

namespace MikuMikuWorld
{
	// A recorded draw command. The web build collects these on the CPU and
	// hands them to JavaScript, which uploads/renders them with WebGL2.
	//
	// - Note/stage quads store world-space positions (x,y) and are projected
	//   by the orthographic stage transform in the web renderer.
	// - Effect quads are pre-projected on the CPU by view*projection and store
	//   NDC positions, rendered directly (passthrough).
	struct EffectDrawCommand
	{
		// World-space xyz for note/stage quads (w = 1); clip-space xyzw for
		// effect quads (the GPU does the perspective divide + clipping).
		std::array<DirectX::XMFLOAT4, 4> position;
		std::array<DirectX::XMFLOAT2, 4> uv;
		DirectX::XMFLOAT4 color{ 1, 1, 1, 1 };
		int texture{ -1 };
		int order{ 0 };
		float blend{ 0.0f };
		bool isEffect{ false };
	};

	class Renderer
	{
	public:
		std::vector<EffectDrawCommand> commands;

		inline void clear() { commands.clear(); }

		void setEffectMatrices(const DirectX::XMMATRIX& viewMatrix, const DirectX::XMMATRIX& projectionMatrix)
		{
			effectView = viewMatrix;
			effectProjection = projectionMatrix;
		}

		void setUVCoords(const Texture& tex, float x1, float x2, float y1, float y2,
			DirectX::XMFLOAT2 uv[4]) const
		{
			const float left = x1 / tex.getWidth();
			const float right = x2 / tex.getWidth();
			const float top = y1 / tex.getHeight();
			const float bottom = y2 / tex.getHeight();
			uv[0] = { right, top };
			uv[1] = { right, bottom };
			uv[2] = { left, bottom };
			uv[3] = { left, top };
		}

		// World-space quads (notes, stage, lanes, holds).
		void pushQuad(const std::array<DirectX::XMFLOAT4, 4>& pos,
			const DirectX::XMFLOAT2 uv[4], const DirectX::XMMATRIX& m,
			const DirectX::XMFLOAT4& col, int tex, int z, float blend)
		{
			EffectDrawCommand cmd;
			cmd.color = col;
			cmd.texture = tex;
			cmd.order = z;
			cmd.blend = blend;
			cmd.isEffect = false;
			for (int i = 0; i < 4; ++i)
			{
				DirectX::XMFLOAT4 out;
				DirectX::XMStoreFloat4(&out, DirectX::XMVector3Transform(
					DirectX::XMLoadFloat4(&pos[i]), m));
				cmd.position[i] = { out.x, out.y, out.z, 1.0f };
				cmd.uv[i] = uv[i];
			}
			commands.push_back(cmd);
		}

		void drawQuad(const std::array<DirectX::XMFLOAT4, 4>& pos, const DirectX::XMMATRIX& m,
			const Texture& tex, float x1, float x2, float y1, float y2, const Color& tint, int z)
		{
			DirectX::XMFLOAT2 uv[4];
			setUVCoords(tex, x1, x2, y1, y2, uv);
			pushQuad(pos, uv, m, { tint.r, tint.g, tint.b, tint.a }, tex.getID(), z, 0.0f);
		}

		void drawQuad(const Vector2& p1, const Vector2& p2, const Vector2& p3, const Vector2& p4,
			const Texture& tex, float x1, float x2, float y1, float y2, const Color& tint, int z)
		{
			std::array<DirectX::XMFLOAT4, 4> pos = {
				DirectX::XMFLOAT4{ p4.x, p4.y, 0.0f, 1.0f },
				DirectX::XMFLOAT4{ p2.x, p2.y, 0.0f, 1.0f },
				DirectX::XMFLOAT4{ p1.x, p1.y, 0.0f, 1.0f },
				DirectX::XMFLOAT4{ p3.x, p3.y, 0.0f, 1.0f },
			};
			drawQuad(pos, DirectX::XMMatrixIdentity(), tex, x1, x2, y1, y2, tint, z);
		}

		void drawRectangle(Vector2 position, Vector2 size, const Texture& tex,
			float x1, float x2, float y1, float y2, Color tint, int z)
		{
			const Vector2 p1{ position.x, position.y };
			const Vector2 p2{ position.x + size.x, position.y };
			const Vector2 p3{ position.x + size.x, position.y + size.y };
			const Vector2 p4{ position.x, position.y + size.y };
			drawQuad(p4, p3, p1, p2, tex, x1, x2, y1, y2, tint, z);
		}

		// Effect quads: pre-project to NDC by model * view * projection.
		void drawQuadWithBlend(const DirectX::XMMATRIX& m, const Texture& tex, int splitX, int splitY,
			int frame, const Color& tint, int z, float blend, int flipUVs)
		{
			if (splitX <= 0 || splitY <= 0) return;

			static constexpr std::array<DirectX::XMFLOAT4, 4> kVertices{ {
				{ 0.5f, 0.5f, 0.0f, 1.0f },
				{ 0.5f, -0.5f, 0.0f, 1.0f },
				{ -0.5f, -0.5f, 0.0f, 1.0f },
				{ -0.5f, 0.5f, 0.0f, 1.0f },
			} };

			EffectDrawCommand cmd;
			cmd.color = { tint.r, tint.g, tint.b, tint.a };
			cmd.texture = tex.getID();
			cmd.order = z;
			cmd.blend = blend;
			cmd.isEffect = true;
			for (int i = 0; i < 4; ++i)
			{
				// Match MMW's Renderer::pushQuad: apply the particle matrix as a
				// 2D transform (particles live on the stage plane; the camera
				// supplies the perspective). XMVector2Transform keeps the Z
				// contribution of the quad's in-plane axes, which is what makes
				// horizontal billboards lie flat on the stage.
				DirectX::XMFLOAT4 world;
				DirectX::XMStoreFloat4(&world, DirectX::XMVector2Transform(
					DirectX::XMLoadFloat4(&kVertices[i]), m));

				DirectX::XMVECTOR value = DirectX::XMLoadFloat4(&world);
				value = DirectX::XMVector4Transform(value, effectView);
				value = DirectX::XMVector4Transform(value, effectProjection);
				// Keep clip-space (including w) so the GPU does the perspective
				// divide and near-plane clipping correctly.
				DirectX::XMStoreFloat4(&cmd.position[i], value);
			}

			const int row = frame / splitX;
			const int col = frame % splitX;
			const float w = static_cast<float>(tex.getWidth() / splitX);
			const float h = static_cast<float>(tex.getHeight() / splitY);
			const float x1 = static_cast<float>(col) * w;
			const float x2 = x1 + w;
			const float y1 = static_cast<float>(row) * h;
			const float y2 = y1 + h;
			if (flipUVs)
			{
				cmd.uv = {
					DirectX::XMFLOAT2{ x1 / tex.getWidth(), y1 / tex.getHeight() },
					DirectX::XMFLOAT2{ x2 / tex.getWidth(), y1 / tex.getHeight() },
					DirectX::XMFLOAT2{ x2 / tex.getWidth(), y2 / tex.getHeight() },
					DirectX::XMFLOAT2{ x1 / tex.getWidth(), y2 / tex.getHeight() },
				};
			}
			else
			{
				cmd.uv = {
					DirectX::XMFLOAT2{ x2 / tex.getWidth(), y1 / tex.getHeight() },
					DirectX::XMFLOAT2{ x2 / tex.getWidth(), y2 / tex.getHeight() },
					DirectX::XMFLOAT2{ x1 / tex.getWidth(), y2 / tex.getHeight() },
					DirectX::XMFLOAT2{ x1 / tex.getWidth(), y1 / tex.getHeight() },
				};
			}
			commands.push_back(cmd);
		}

	private:
		DirectX::XMMATRIX effectView = DirectX::XMMatrixIdentity();
		DirectX::XMMATRIX effectProjection = DirectX::XMMatrixIdentity();
	};
}
