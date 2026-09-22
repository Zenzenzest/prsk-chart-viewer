#pragma once
#include "Score.h"
#include "Constants.h"
#include "PreviewData.h"

namespace MikuMikuWorld
{
	// Lightweight stand-in for MMW's editor ScoreContext. Carries only the
	// data the preview/effect engine needs to run headlessly.
	class ScoreContext
	{
	public:
		Score score;
		Engine::DrawData scorePreviewDrawData;
		int currentTick{ 0 };
		float currentTime{ 0.0f };

		float getTimeAtCurrentTick() const { return currentTime; }
	};
}
