#pragma once
#include <vector>
#include <map>
#include <string>
#include "Rendering/Texture.h"
#include "PreviewEngine.h"
#include "Particle.h"
#include "JsonIO.h"

namespace MikuMikuWorld
{
	typedef std::map<int, Effect::Particle> ParticleIdMap;

	class ResourceManager
	{
	public:
		static std::vector<Texture> textures;
		static std::vector<SpriteTransform> spriteTransforms;

		static int getTexture(const std::string& name);
		static int addTexture(Texture texture);

		static void loadTransformsFromString(const std::string& text);

		// Loads a particle effect hierarchy from an in-memory JSON string.
		static int loadParticleEffectFromString(const std::string& effectName, const std::string& jsonText);

		static Effect::Particle& getParticleEffect(int id);
		static int getRootParticleIdByName(const std::string& name);

		static void removeAllParticleEffects();

	private:
		static int nextParticleId;
		static ParticleIdMap particleIdMap;
		static std::map<std::string, int> effectNameToRootIdMap;

		static int readParticle(const nlohmann::json& j);
	};
}
