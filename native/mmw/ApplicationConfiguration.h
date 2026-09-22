#pragma once
#include "Utilities.h"

namespace MikuMikuWorld
{
	// Minimal subset of MMW's ApplicationConfiguration covering the fields the
	// preview/effect engine reads. Values are fed from the web UI.
	struct ApplicationConfiguration
	{
		bool pvMirrorScore{ false };
		bool pvFlickAnimation{ true };
		bool pvSimultaneousLine{ true };
		bool pvHoldAnimation{ true };
		float pvNoteSpeed{ 10.5f };
		float pvHoldAlpha{ 0.74f };
		float pvGuideAlpha{ 0.5f };
		float pvStageCover{ 0.0f };
		float pvStageOpacity{ 1.0f };
		float pvBackgroundBrightness{ 1.0f };
		int pvEffectsProfile{ 0 };
		int notesSkin{ 0 };
	};

	inline ApplicationConfiguration config{};
}
