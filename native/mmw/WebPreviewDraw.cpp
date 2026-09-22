// Note / lane / hold / stage drawing, adapted from MikuMikuWorld's
// ScorePreview.cpp (MIT, (c) Crash5b). Reworked into free functions that draw
// into the web CPU Renderer instead of the desktop OpenGL renderer.
#include <algorithm>
#include <array>
#include <cmath>
#include <functional>

#include "ScoreContext.h"
#include "PreviewEngine.h"
#include "Note.h"
#include "NoteSkin.h"
#include "ImageCrop.h"
#include "ResourceManager.h"
#include "Rendering/Renderer.h"
#include "Math.h"
#include "Constants.h"
#include "ApplicationConfiguration.h"

namespace MikuMikuWorld::WebPreview
{
	using namespace Engine;

	constexpr float SCALED_ASPECT_RATIO =
		(STAGE_TARGET_WIDTH * STAGE_WIDTH_RATIO) / (STAGE_TARGET_HEIGHT * STAGE_HEIGHT_RATIO);

	constexpr int NOTE_SIDE_WIDTH = 91;
	constexpr int NOTE_SIDE_PAD = 10;
	constexpr int HOLD_XCUTOFF = 36;
	constexpr int GUIDE_XCUTOFF = 3;
	constexpr int GUIDE_Y_TOP_CUTOFF = -41;
	constexpr int GUIDE_Y_BOTTOM_CUTOFF = -12;
	constexpr int MAX_FLICK_SPRITES = 6;
	constexpr double NUM_PI = 3.14159265358979323846;

	const Color defaultTint{ 1.0f, 1.0f, 1.0f, 1.0f };

	static const Texture* getNoteTexture()
	{
		const int idx = noteSkins.getItemIndex(NoteSkinItem::Notes);
		if (idx < 0 || idx >= static_cast<int>(ResourceManager::textures.size()))
			return nullptr;
		return &ResourceManager::textures[idx];
	}

	void drawStage(Renderer* renderer)
	{
		const int index = ResourceManager::getTexture("stage");
		if (index == -1)
			return;
		const Texture& stage = ResourceManager::textures[index];
		const size_t sprIndex = SPR_SEKAI_STAGE;
		if (!isArrayIndexInBounds(sprIndex, stage.sprites))
			return;
		const Sprite& stageSprite = stage.sprites[sprIndex];
		constexpr float stageWidth = (STAGE_TEX_WIDTH / STAGE_LANE_WIDTH) * STAGE_NUM_LANES;
		constexpr float stageLeft = -stageWidth / 2;
		constexpr float stageTop = STAGE_LANE_TOP / STAGE_LANE_HEIGHT;
		constexpr float stageHeight = STAGE_TEX_HEIGHT / STAGE_LANE_HEIGHT;
		renderer->drawRectangle({ stageLeft, stageTop }, { stageWidth, stageHeight }, stage,
			stageSprite.getX1(), stageSprite.getX2(), stageSprite.getY1(), stageSprite.getY2(),
			defaultTint.scaleAlpha(config.pvStageOpacity), -1);
	}

	void drawLines(const ScoreContext& context, Renderer* renderer)
	{
		if (!config.pvSimultaneousLine)
			return;
		const Texture* texPtr = getNoteTexture();
		if (!texPtr)
			return;
		const Texture& texture = *texPtr;

		const double scaled_tm = accumulateScaledDuration(context.currentTick, TICKS_PER_BEAT,
			context.score.tempoChanges, context.score.hiSpeedChanges);
		const auto& drawData = context.scorePreviewDrawData.drawingLines;

		const size_t sprIndex = SPR_SIMULTANEOUS_CONNECTION;
		if (!isArrayIndexInBounds(sprIndex, texture.sprites))
			return;
		const Sprite& sprite = texture.sprites[sprIndex];
		const size_t transIndex = static_cast<size_t>(SpriteType::SimultaneousLine);
		if (!isArrayIndexInBounds(transIndex, ResourceManager::spriteTransforms))
			return;
		const SpriteTransform& lineTransform = ResourceManager::spriteTransforms[transIndex];
		const float noteTop = 1.f + getNoteHeight();
		const float noteBottom = 1.f - getNoteHeight();

		for (const auto& line : drawData)
		{
			if (scaled_tm < line.visualTime.min || scaled_tm > line.visualTime.max)
				continue;
			float noteLeft = line.xPos.min;
			float noteRight = line.xPos.max;
			if (config.pvMirrorScore)
			{
				noteLeft *= -1;
				noteRight *= -1;
				std::swap(noteLeft, noteRight);
			}
			const float y = static_cast<float>(approach(line.visualTime.min, line.visualTime.max, scaled_tm));
			const auto vPos = lineTransform.apply(perspectiveQuadvPos(noteLeft, noteRight, noteTop, noteBottom));
			const auto model = DirectX::XMMatrixScaling(y, y, 1.f);
			renderer->drawQuad(vPos, model, texture, sprite.getX1(), sprite.getX2(), sprite.getY1(), sprite.getY2(),
				defaultTint, getZIndex(SpriteLayer::UNDER_NOTE_EFFECT, 0, y));
		}
	}

	void drawHoldTicks(const ScoreContext& context, Renderer* renderer)
	{
		const Texture* texPtr = getNoteTexture();
		if (!texPtr)
			return;
		const Texture& texture = *texPtr;

		const double scaled_tm = accumulateScaledDuration(context.currentTick, TICKS_PER_BEAT,
			context.score.tempoChanges, context.score.hiSpeedChanges);
		const float notesHeight = getNoteHeight() * 1.3f;
		const float w = notesHeight / SCALED_ASPECT_RATIO;
		const float noteTop = 1.f + notesHeight;
		const float noteBottom = 1.f - notesHeight;

		for (const auto& tick : context.scorePreviewDrawData.drawingHoldTicks)
		{
			if (scaled_tm < tick.visualTime.min || scaled_tm > tick.visualTime.max)
				continue;
			const int sprIndex = getNoteSpriteIndex(context.score.notes.at(tick.refID));
			if (!isArrayIndexInBounds(sprIndex, texture.sprites))
				continue;
			const Sprite& sprite = texture.sprites[sprIndex];
			const size_t transIndex = static_cast<size_t>(SpriteType::HoldTick);
			if (!isArrayIndexInBounds(transIndex, ResourceManager::spriteTransforms))
				return;
			const SpriteTransform& transform = ResourceManager::spriteTransforms[transIndex];
			const float y = static_cast<float>(approach(tick.visualTime.min, tick.visualTime.max, scaled_tm));
			const float tickCenter = tick.center * (config.pvMirrorScore ? -1.f : 1.f);

			const auto vPos = transform.apply(quadvPos(tickCenter - w, tickCenter + w, noteTop, noteBottom));
			const auto model = DirectX::XMMatrixScaling(y, y, 1.f);
			renderer->drawQuad(vPos, model, texture, sprite.getX1(), sprite.getX2(), sprite.getY1(), sprite.getY2(),
				defaultTint, getZIndex(SpriteLayer::DIAMOND, tickCenter, y));
		}
	}

	void drawNoteBase(Renderer* renderer, const Note& note, float noteLeft, float noteRight, float y, float zScalar = 1.f)
	{
		const Texture* texPtr = getNoteTexture();
		if (!texPtr)
			return;
		const Texture& texture = *texPtr;
		const int sprIndex = getNoteSpriteIndex(note);
		if (!isArrayIndexInBounds(sprIndex, texture.sprites))
			return;
		const Sprite& sprite = texture.sprites[sprIndex];

		const size_t mIdx = static_cast<size_t>(SpriteType::NoteMiddle);
		const size_t lIdx = static_cast<size_t>(SpriteType::NoteLeft);
		const size_t rIdx = static_cast<size_t>(SpriteType::NoteRight);
		if (!isArrayIndexInBounds(mIdx, ResourceManager::spriteTransforms) ||
			!isArrayIndexInBounds(lIdx, ResourceManager::spriteTransforms) ||
			!isArrayIndexInBounds(rIdx, ResourceManager::spriteTransforms))
			return;
		const SpriteTransform& mTransform = ResourceManager::spriteTransforms[mIdx];
		const SpriteTransform& lTransform = ResourceManager::spriteTransforms[lIdx];
		const SpriteTransform& rTransform = ResourceManager::spriteTransforms[rIdx];

		const float noteHeight = getNoteHeight();
		const float noteTop = 1.f - noteHeight;
		const float noteBottom = 1.f + noteHeight;
		if (config.pvMirrorScore)
		{
			noteLeft *= -1;
			noteRight *= -1;
			std::swap(noteLeft, noteRight);
		}
		const int zIndex = getZIndex(!note.friction ? SpriteLayer::BASE_NOTE : SpriteLayer::TICK_NOTE,
			noteLeft + (noteRight - noteLeft) / 2.f, y * zScalar);
		const auto model = DirectX::XMMatrixScaling(y, y, 1.f);

		auto vPos = mTransform.apply(perspectiveQuadvPos(noteLeft + 0.25f, noteRight - 0.3f, noteTop, noteBottom));
		renderer->drawQuad(vPos, model, texture,
			sprite.getX1() + NOTE_SIDE_WIDTH, sprite.getX2() - NOTE_SIDE_WIDTH, sprite.getY1(), sprite.getY2(),
			defaultTint, zIndex);

		vPos = lTransform.apply(perspectiveQuadvPos(noteLeft, noteLeft + 0.25f, noteTop, noteBottom));
		renderer->drawQuad(vPos, model, texture,
			sprite.getX1() + NOTE_SIDE_PAD, sprite.getX1() + NOTE_SIDE_WIDTH, sprite.getY1(), sprite.getY2(),
			defaultTint, zIndex);

		vPos = rTransform.apply(perspectiveQuadvPos(noteRight - 0.3f, noteRight, noteTop, noteBottom));
		renderer->drawQuad(vPos, model, texture,
			sprite.getX2() - NOTE_SIDE_WIDTH, sprite.getX2() - NOTE_SIDE_PAD, sprite.getY1(), sprite.getY2(),
			defaultTint, zIndex);
	}

	void drawTraceDiamond(Renderer* renderer, const Note& note, float noteLeft, float noteRight, float y)
	{
		const Texture* texPtr = getNoteTexture();
		if (!texPtr)
			return;
		const Texture& texture = *texPtr;
		const int frictionSprIndex = getFrictionSpriteIndex(note);
		if (!isArrayIndexInBounds(frictionSprIndex, texture.sprites))
			return;
		const Sprite& frictionSpr = texture.sprites[frictionSprIndex];
		const size_t transIndex = static_cast<size_t>(SpriteType::TraceDiamond);
		if (!isArrayIndexInBounds(transIndex, ResourceManager::spriteTransforms))
			return;
		const SpriteTransform& transform = ResourceManager::spriteTransforms[transIndex];

		const float w = getNoteHeight() / SCALED_ASPECT_RATIO;
		const float noteTop = 1.f + getNoteHeight();
		const float noteBottom = 1.f - getNoteHeight();
		if (config.pvMirrorScore)
		{
			noteLeft *= -1;
			noteRight *= -1;
			std::swap(noteLeft, noteRight);
		}
		const float noteCenter = noteLeft + (noteRight - noteLeft) / 2.f;
		const int zIndex = getZIndex(SpriteLayer::DIAMOND, noteCenter, y);

		const auto vPos = transform.apply(quadvPos(noteCenter - w, noteCenter + w, noteTop, noteBottom));
		const auto model = DirectX::XMMatrixScaling(y, y, 1.f);
		renderer->drawQuad(vPos, model, texture, frictionSpr.getX1(), frictionSpr.getX2(),
			frictionSpr.getY1(), frictionSpr.getY2(), defaultTint, zIndex);
	}

	void drawFlickArrow(Renderer* renderer, const Note& note, float y, double time)
	{
		const Texture* texPtr = getNoteTexture();
		if (!texPtr)
			return;
		const Texture& texture = *texPtr;
		const int sprIndex = getFlickArrowSpriteIndex(note);
		if (!isArrayIndexInBounds(sprIndex, texture.sprites))
			return;
		const Sprite& arrowSprite = texture.sprites[sprIndex];
		const size_t flickTransformIdx = static_cast<size_t>(
			std::clamp(note.width, 1, MAX_FLICK_SPRITES) - 1 +
			static_cast<int>((note.flick == FlickType::Left || note.flick == FlickType::Right)
				? SpriteType::FlickArrowLeft : SpriteType::FlickArrowUp));
		if (!isArrayIndexInBounds(flickTransformIdx, ResourceManager::spriteTransforms))
			return;
		const SpriteTransform& transform = ResourceManager::spriteTransforms[flickTransformIdx];

		const int mirror = config.pvMirrorScore ? -1 : 1;
		const int flickDirection = mirror * (note.flick == FlickType::Left ? -1 : (note.flick == FlickType::Right ? 1 : 0));
		const float center = getNoteCenter(note) * mirror;
		const float w = std::clamp(note.width, 0, MAX_FLICK_SPRITES) *
			(note.flick == FlickType::Right ? -1.f : 1.f) * mirror / 4.f;

		const auto vPos = transform.apply(quadvPos(center - w, center + w, 1.f,
			1.f - 2.f * std::abs(w) * SCALED_ASPECT_RATIO));
		const int zIndex = getZIndex(SpriteLayer::FLICK_ARROW, center, y);

		if (config.pvFlickAnimation)
		{
			const double t = std::fmod(time, 0.5) / 0.5;
			const auto cubicEaseIn = [](double v) { return v * v * v; };
			const auto animationVector = DirectX::XMVectorScale(
				DirectX::XMVectorSet(static_cast<float>(flickDirection), -2.f * SCALED_ASPECT_RATIO, 0.f, 0.f),
				static_cast<float>(t));
			const auto model = DirectX::XMMatrixTranslationFromVector(animationVector) *
				DirectX::XMMatrixScaling(y, y, 1.f);
			renderer->drawQuad(vPos, model, texture, arrowSprite.getX1(), arrowSprite.getX2(),
				arrowSprite.getY1(), arrowSprite.getY2(),
				defaultTint.scaleAlpha(static_cast<float>(1 - cubicEaseIn(t))), zIndex);
		}
		else
		{
			const auto model = DirectX::XMMatrixScaling(y, y, 1.f);
			renderer->drawQuad(vPos, model, texture, arrowSprite.getX1(), arrowSprite.getX2(),
				arrowSprite.getY1(), arrowSprite.getY2(), defaultTint, zIndex);
		}
	}

	void drawNotes(const ScoreContext& context, Renderer* renderer)
	{
		const double current_tm = accumulateDuration(context.currentTick, TICKS_PER_BEAT, context.score.tempoChanges);
		const double scaled_tm = accumulateScaledDuration(context.currentTick, TICKS_PER_BEAT,
			context.score.tempoChanges, context.score.hiSpeedChanges);
		const auto& drawData = context.scorePreviewDrawData;

		// Every note's visual window is [target - D, target] with the same D, so
		// looking up the sorted order by max (= target) yields a contiguous slice.
		const double noteDuration = getNoteDuration(config.pvNoteSpeed);
		const double windowMin = scaled_tm - 1e-6;
		const double windowMax = scaled_tm + noteDuration + 1e-6;
		const auto& order = drawData.drawingNoteOrder;
		const auto& allNotes = drawData.drawingNotes;
		const auto first = std::lower_bound(order.begin(), order.end(), windowMin,
			[&allNotes](int idx, double v) { return allNotes[idx].visualTime.max < v; });

		auto& window = drawData.drawingNoteWindow;
		window.clear();
		for (auto it = first; it != order.end(); ++it)
		{
			if (allNotes[*it].visualTime.max > windowMax)
				break;
			window.push_back(*it);
		}
		// Restore the original draw order (the sort above is by time).
		std::sort(window.begin(), window.end());

		for (int noteIndex : window)
		{
			const auto& note = allNotes[noteIndex];
			const Note& noteData = context.score.notes.at(note.refID);
			const double y = approach(note.visualTime.min, note.visualTime.max, scaled_tm);
			const float l = laneToLeft(noteData.lane);
			const float r = laneToLeft(noteData.lane) + noteData.width;
			drawNoteBase(renderer, noteData, l, r, static_cast<float>(y));
			if (noteData.friction)
				drawTraceDiamond(renderer, noteData, l, r, static_cast<float>(y));
			if (noteData.isFlick())
				drawFlickArrow(renderer, noteData, static_cast<float>(y), current_tm);
		}
	}

	void drawHoldCurves(const ScoreContext& context, Renderer* renderer)
	{
		const float total_tm = accumulateDuration(context.scorePreviewDrawData.maxTicks, TICKS_PER_BEAT, context.score.tempoChanges);
		const double current_tm = accumulateDuration(context.currentTick, TICKS_PER_BEAT, context.score.tempoChanges);
		const double current_stm = accumulateScaledDuration(context.currentTick, TICKS_PER_BEAT,
			context.score.tempoChanges, context.score.hiSpeedChanges);
		const float noteDuration = getNoteDuration(config.pvNoteSpeed);
		const double visible_stm = current_stm + noteDuration;
		const float mirror = config.pvMirrorScore ? -1.f : 1.f;
		const auto& drawData = context.scorePreviewDrawData;

		for (const auto& segment : drawData.drawingHoldSegments)
		{
			if ((std::min(segment.headTime, segment.tailTime) > visible_stm && segment.startTime > current_tm) ||
				current_tm >= segment.endTime)
				continue;

			if (!segment.startNote)
				continue;
			const Note& holdStart = *segment.startNote;
			const float holdStartCenter = getNoteCenter(holdStart) * mirror;
			const bool isHoldActivated = current_tm >= segment.activeTime;
			const bool isSegmentActivated = current_tm >= segment.startTime;

			const int textureID = noteSkins.getItemIndex(segment.isGuide ? NoteSkinItem::TouchLine : NoteSkinItem::LongNote);
			if (textureID == -1)
				continue;
			const Texture& texture = ResourceManager::textures[textureID];
			const int sprIndex = (!holdStart.critical ? 1 : 3);
			if (!isArrayIndexInBounds(sprIndex, texture.sprites))
				continue;
			const Sprite& segmentSprite = texture.sprites[sprIndex];

			const double segmentHead_stm = std::min(segment.headTime, segment.tailTime);
			const double segmentTail_stm = std::max(segment.headTime, segment.tailTime);
			const double segmentStart_stm = std::max(segmentHead_stm, current_stm);
			const double segmentEnd_stm = std::min(segmentTail_stm, visible_stm);
			double segmentStartProgress, segmentEndProgress, holdStartProgress = 0, holdEndProgress = 0;

			if (!isSegmentActivated)
			{
				segmentStartProgress = 0;
				segmentEndProgress = unlerpD(segmentHead_stm, segmentTail_stm, segmentEnd_stm);
			}
			else
			{
				segmentStartProgress = unlerpD(segment.startTime, segment.endTime, current_tm);
				segmentEndProgress = lerpD(segmentStartProgress, 1.0, unlerpD(current_stm, segmentTail_stm, segmentEnd_stm));
			}

			const int steps = (segment.ease == EaseType::Linear ? 10 : 15) +
				static_cast<int>(std::log(std::max((segmentEnd_stm - segmentStart_stm) / noteDuration, 4.5399e-5)) + 0.5);
			const auto ease = getEaseFunction(segment.ease);
			float startLeft = segment.headLeft;
			float startRight = segment.headRight;
			const float endLeft = segment.tailLeft;
			const float endRight = segment.tailRight;

			if (isSegmentActivated && segment.startNormal)
			{
				const float l = ease(startLeft, endLeft, static_cast<float>(segmentStartProgress));
				const float r = ease(startRight, endRight, static_cast<float>(segmentStartProgress));
				drawNoteBase(renderer, holdStart, l, r, 1.f, static_cast<float>(segment.activeTime / total_tm));
				if (holdStart.friction)
					drawTraceDiamond(renderer, holdStart, l, r, 1.f);
			}

			if (config.pvMirrorScore)
			{
				startLeft *= -1;
				startRight *= -1;
				std::swap(startLeft, startRight);
			}

			if (segment.isGuide)
			{
				const double totalJoints = segment.totalJoints;
				const double headProgress = segment.tailStepIndex / totalJoints;
				const double tailProgress = (segment.tailStepIndex + 1) / totalJoints;
				if (!isSegmentActivated)
				{
					holdStartProgress = headProgress;
					holdEndProgress = lerpD(headProgress, tailProgress, unlerpD(segmentHead_stm, segmentTail_stm, segmentEnd_stm));
				}
				else
				{
					holdStartProgress = lerpD(headProgress, tailProgress, unlerp(segment.startTime, segment.endTime, current_tm));
					holdEndProgress = lerpD(holdStartProgress, tailProgress, unlerpD(current_stm, segment.tailTime, segmentEnd_stm));
				}
			}

			double from_percentage = 0;
			double stepStart_stm = segmentStart_stm;
			double stepTop = approach(stepStart_stm - noteDuration, stepStart_stm, current_stm);
			double stepStartProgress = segmentStartProgress;

			const auto model = DirectX::XMMatrixIdentity();
			const float alpha = segment.isGuide ? config.pvGuideAlpha : config.pvHoldAlpha;
			const int zIndex = getZIndex(segment.isGuide ? SpriteLayer::GUIDE_PATH : SpriteLayer::HOLD_PATH,
				holdStartCenter, static_cast<float>(segment.activeTime / total_tm));

			for (int i = 0; i < steps; i++)
			{
				const double to_percentage = double(i + 1) / steps;
				const double stepEnd_stm = lerpD(segmentStart_stm, segmentEnd_stm, to_percentage);
				const double stepBottom = approach(stepEnd_stm - noteDuration, stepEnd_stm, current_stm);
				const double stepEndProgress = lerpD(segmentStartProgress, segmentEndProgress, to_percentage);

				const float stepStartLeft = ease(startLeft, endLeft, static_cast<float>(stepStartProgress));
				const float stepEndLeft = ease(startLeft, endLeft, static_cast<float>(stepEndProgress));
				const float stepStartRight = ease(startRight, endRight, static_cast<float>(stepStartProgress));
				const float stepEndRight = ease(startRight, endRight, static_cast<float>(stepEndProgress));

				const auto vPos = perspectiveQuadvPos(stepStartLeft, stepEndLeft, stepStartRight, stepEndRight,
					static_cast<float>(stepTop), static_cast<float>(stepBottom));

				float spr_x1, spr_x2, spr_y1, spr_y2;
				if (segment.isGuide)
				{
					spr_x1 = segmentSprite.getX1() + GUIDE_XCUTOFF;
					spr_x2 = segmentSprite.getX2() - GUIDE_XCUTOFF;
					spr_y1 = lerp(segmentSprite.getY2() - GUIDE_Y_BOTTOM_CUTOFF,
						segmentSprite.getY1() + GUIDE_Y_TOP_CUTOFF,
						static_cast<float>(lerpD(holdStartProgress, holdEndProgress, from_percentage)));
					spr_y2 = lerp(segmentSprite.getY2() - GUIDE_Y_BOTTOM_CUTOFF,
						segmentSprite.getY1() + GUIDE_Y_TOP_CUTOFF,
						static_cast<float>(lerpD(holdStartProgress, holdEndProgress, to_percentage)));
				}
				else
				{
					spr_x1 = segmentSprite.getX1() + HOLD_XCUTOFF;
					spr_x2 = segmentSprite.getX2() - HOLD_XCUTOFF;
					spr_y1 = segmentSprite.getY1();
					spr_y2 = segmentSprite.getY2();
				}

				if (config.pvHoldAnimation && isHoldActivated && isArrayIndexInBounds(sprIndex - 1, texture.sprites))
				{
					const Sprite& activeSprite = texture.sprites[sprIndex - 1];
					const int norm2ActiveOffset = static_cast<int>(activeSprite.getY1() - segmentSprite.getY1());
					const double delta_tm = current_tm - segment.activeTime;
					const float normalAplha = static_cast<float>((std::cos(delta_tm * NUM_PI * 2) + 2) / 3.);
					renderer->drawQuad(vPos, model, texture, spr_x1, spr_x2, spr_y1, spr_y2,
						defaultTint.scaleAlpha(alpha * normalAplha), zIndex);
					renderer->drawQuad(vPos, model, texture, spr_x1, spr_x2,
						spr_y1 + norm2ActiveOffset, spr_y2 + norm2ActiveOffset,
						defaultTint.scaleAlpha(alpha * (1.f - normalAplha)), zIndex);
				}
				else
				{
					renderer->drawQuad(vPos, model, texture, spr_x1, spr_x2, spr_y1, spr_y2,
						defaultTint.scaleAlpha(alpha), zIndex);
				}

				from_percentage = to_percentage;
				stepStart_stm = stepEnd_stm;
				stepTop = stepBottom;
				stepStartProgress = stepEndProgress;
			}
		}
	}
}
