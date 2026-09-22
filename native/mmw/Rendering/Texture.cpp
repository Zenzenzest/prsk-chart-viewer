#include "Texture.h"
#include "IO.h"
#include <cstdlib>

namespace MikuMikuWorld
{
	Texture::Texture(const std::string& filename, TextureFilterMode, TextureFilterMode)
	{
		this->filename = filename;
	}

	Texture::Texture(const std::string& filename, TextureFilterMode)
	{
		this->filename = filename;
	}

	Texture::Texture(const std::string& filename)
	{
		this->filename = filename;
	}

	void Texture::read(const std::string& filename, TextureFilterMode, TextureFilterMode)
	{
		this->filename = filename;
	}

	void Texture::readSprites(const std::string& filename)
	{
		(void)filename;
	}

	Sprite parseSpriteLine(const std::string& line)
	{
		std::vector<std::string> values = IO::split(line, ",");
		int x = values.size() > 0 ? atoi(values[0].c_str()) : 0;
		int y = values.size() > 1 ? atoi(values[1].c_str()) : 0;
		int w = values.size() > 2 ? atoi(values[2].c_str()) : 0;
		int h = values.size() > 3 ? atoi(values[3].c_str()) : 0;
		return Sprite(static_cast<float>(x), static_cast<float>(y),
			static_cast<float>(w), static_cast<float>(h));
	}

	void Texture::readSpritesFromString(const std::string& text)
	{
		std::string current;
		const auto flush = [&](const std::string& raw) {
			const std::string line = IO::trim(raw);
			if (line.empty() || line[0] == '#')
				return;
			sprites.push_back(parseSpriteLine(line));
		};

		for (char c : text)
		{
			if (c == '\n')
			{
				if (!current.empty() && current.back() == '\r')
					current.pop_back();
				flush(current);
				current.clear();
			}
			else
			{
				current.push_back(c);
			}
		}
		flush(current);
	}
}
