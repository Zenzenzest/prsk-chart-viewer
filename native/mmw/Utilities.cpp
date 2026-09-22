#include "Utilities.h"
#include "Math.h"

namespace MikuMikuWorld
{
	Random globalRandom{};

	float Random::get(float min, float max)
	{
		float factor = dist(gen);
		return lerp(min, max, factor);
	}

	float Random::get()
	{
		return dist(gen);
	}

	void Random::setSeed(int seed)
	{
		gen.seed(seed);
	}

	uint32_t RandN::xorShift()
	{
		uint32_t t = x ^ (x << 11);
		x = y; y = z; z = w;
		return w = (w ^ (w >> 19)) ^ (t ^ (t >> 8));
	}

	uint32_t RandN::nextUInt32()
	{
		return xorShift();
	}

	float RandN::nextFloat()
	{
		return 1.0f - nextFloatRange(0.0f, 1.0f);
	}

	float RandN::nextFloatRange(float min, float max)
	{
		return (min - max) * ((float)(xorShift() << 9) / 0xFFFFFFFF) + max;
	}

	void RandN::setSeed(uint32_t seed)
	{
		x = (uint32_t)seed;
		y = (uint32_t)(MT19937 * x + 1);
		z = (uint32_t)(MT19937 * y + 1);
		w = (uint32_t)(MT19937 * z + 1);
	}

	void RandN4::setSeed(uint32_t seed)
	{
		uint32_t x = seed;
		a.setSeed(x);
		x += 367;
		b.setSeed(x);
		x += 367;
		c.setSeed(x);
		x += 367;
		d.setSeed(x);
	}

	std::array<float, 4> RandN4::nextFloat()
	{
		return { a.nextFloat(), b.nextFloat(), c.nextFloat(), d.nextFloat() };
	}

	std::array<uint32_t, 4> RandN4::nextUInt32()
	{
		return { a.nextUInt32(), b.nextUInt32(), c.nextUInt32(), d.nextUInt32() };
	}

	std::array<float, 4> RandN4::nextFloatRange(float min, float max)
	{
		return
		{
			a.nextFloatRange(min, max),
			b.nextFloatRange(min, max),
			c.nextFloatRange(min, max),
			d.nextFloatRange(min, max)
		};
	}
}
