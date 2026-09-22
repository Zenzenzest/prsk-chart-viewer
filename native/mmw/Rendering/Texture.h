#pragma once
#include <string>
#include <vector>
#include "Sprite.h"

namespace MikuMikuWorld
{
	enum class WrapMode
	{
		Clamp,
		Repeat
	};

	enum class TextureFilterMode
	{
		Linear,
		Nearest,
		LinearMipMapLinear,
		LinearMipMapNearest,
		NearestMipMapLinear,
		NearestMipMapNearest
	};

	// CPU-side texture descriptor. The actual GPU upload happens in the web
	// renderer; the engine only needs identity, dimensions and sprite rects.
	class Texture
	{
	private:
		std::string name;
		std::string filename;
		int width{ 0 };
		int height{ 0 };
		int glID{ -1 };

	public:
		std::vector<Sprite> sprites;

		Texture() = default;
		Texture(const std::string& filename, TextureFilterMode min, TextureFilterMode mag);
		Texture(const std::string& filename, TextureFilterMode filter);
		explicit Texture(const std::string& filename);

		// Web build: register a texture by name + dimensions (no file/GL).
		Texture(const std::string& name, int width, int height, int id)
			: name(name), filename(name), width(width), height(height), glID(id) {}

		inline int getWidth() const { return width; }
		inline int getHeight() const { return height; }
		inline int getID() const { return glID; }
		inline const std::string& getName() const { return name; }
		inline const std::string& getFilename() const { return filename; }

		void read(const std::string& filename, TextureFilterMode minFilter = TextureFilterMode::Linear, TextureFilterMode magFilter = TextureFilterMode::Linear);
		void readSprites(const std::string& filename);
		// Web build: parse a sprite atlas from an in-memory string.
		void readSpritesFromString(const std::string& text);
	};
}
