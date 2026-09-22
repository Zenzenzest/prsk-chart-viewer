#pragma once
#include "ScoreContext.h"
#include "Rendering/Renderer.h"

namespace MikuMikuWorld::WebPreview
{
	void drawStage(Renderer* renderer);
	void drawLines(const ScoreContext& context, Renderer* renderer);
	void drawHoldCurves(const ScoreContext& context, Renderer* renderer);
	void drawHoldTicks(const ScoreContext& context, Renderer* renderer);
	void drawNotes(const ScoreContext& context, Renderer* renderer);
}
