#include <vector>
#include <array>
#include <string>
#include <cstring>
#include <cmath>
#include <algorithm>
#include <unordered_map>
#include <unordered_set>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#else
#ifndef EMSCRIPTEN_KEEPALIVE
#define EMSCRIPTEN_KEEPALIVE
#endif
#endif

#include "ScoreContext.h"
#include "SusParser.h"
#include "SUS.h"
#include "Constants.h"
#include "ResourceManager.h"
#include "Rendering/Renderer.h"
#include "Rendering/Camera.h"
#include "Score.h"
#include "Tempo.h"
#include "ApplicationConfiguration.h"
#include "NoteSkin.h"
#include "PreviewEngine.h"
#include "WebPreview.h"

namespace MikuMikuWorld
{
	Score webSusToScore(const SUS& sus);
}

namespace
{
	MikuMikuWorld::ScoreContext gContext;
	MikuMikuWorld::Renderer gRenderer;
	MikuMikuWorld::Camera gCamera;
	std::vector<float> gQuadBuffer;
	float gChartEndSec = 0.0f;
	float gLastRenderTime = -1.0e30f;
	bool gLoaded = false;

	constexpr int FLOATS_PER_EFFECT_QUAD = 31;

	float gEffectAspect = 16.0f / 9.0f;

	// MMW's noteEffectsCamera + projection; the CPU renderer pre-projects
	// effect quads into clip space with this.
	void setupEffectRenderer()
	{
		using namespace DirectX;
		const XMMATRIX view = gCamera.getViewMatrix();
		XMMATRIX projection = gCamera.getProjectionMatrix(gEffectAspect, 0.3f, 1000.0f);
		const float projectionScale = std::min(gEffectAspect / (16.0f / 9.0f), 1.0f);
		projection = XMMatrixScaling(projectionScale, projectionScale, 1.0f) * projection;
		gRenderer.setEffectMatrices(view, projection);
	}

	void packEffectQuads()
	{
		// Write straight into a sized buffer instead of 31 push_backs per quad
		// (no per-element capacity checks / reallocation).
		gQuadBuffer.resize(gRenderer.commands.size() * FLOATS_PER_EFFECT_QUAD);
		float* out = gQuadBuffer.data();
		for (const auto& cmd : gRenderer.commands)
		{
			for (int i = 0; i < 4; ++i)
			{
				*out++ = cmd.position[i].x;
				*out++ = cmd.position[i].y;
				*out++ = cmd.position[i].z;
				*out++ = cmd.position[i].w;
			}
			for (int i = 0; i < 4; ++i)
			{
				*out++ = cmd.uv[i].x;
				*out++ = cmd.uv[i].y;
			}
			*out++ = cmd.color.x;
			*out++ = cmd.color.y;
			*out++ = cmd.color.z;
			*out++ = cmd.color.w;
			*out++ = static_cast<float>(cmd.texture);
			*out++ = cmd.blend;
			*out++ = static_cast<float>(cmd.order);
		}
	}

	void setupCamera()
	{
		gCamera.setFov(50.0f);
		gCamera.setRotation(-90.0f, 27.1f);
		gCamera.setPosition({ 0.0f, 5.32f, -5.86f, 0.0f });
		gCamera.positionCamNormal();
	}

	// Hit events for sound scheduling. kind: 0 tap, 1 criticalTap, 2 flick,
	// 3 trace, 4 tick, 5 hold loop (endTimeSec >= 0). flags bit0 = critical.
	std::vector<float> gHitEvents;

	void calculateHitEvents()
	{
		using namespace MikuMikuWorld;
		gHitEvents.clear();
		if (gContext.score.tempoChanges.empty())
			return;

		std::unordered_map<int, HoldStepType> holdStepTypesById;
		for (const auto& [holdId, hold] : gContext.score.holdNotes)
		{
			(void)holdId;
			for (const auto& step : hold.steps)
				holdStepTypesById.emplace(step.ID, step.type);
		}

		std::vector<std::array<float, 7>> events;
		for (const auto& [id, note] : gContext.score.notes)
		{
			(void)id;
			float kind = 0.0f;
			bool playEvent = true;

			if (note.getType() == NoteType::Hold)
				playEvent = gContext.score.holdNotes.at(note.ID).startType == HoldNoteType::Normal;
			else if (note.getType() == NoteType::HoldEnd)
				playEvent = gContext.score.holdNotes.at(note.parentID).endType == HoldNoteType::Normal;

			if (playEvent && note.getType() == NoteType::HoldMid)
			{
				auto it = holdStepTypesById.find(note.ID);
				if (it != holdStepTypesById.end() && it->second == HoldStepType::Hidden)
					playEvent = false;
				else
					kind = 4.0f;
			}
			else if (note.isFlick())
				kind = 2.0f;
			else if (note.friction)
				kind = 3.0f;
			else if (note.critical && note.getType() == NoteType::Tap)
				kind = 1.0f;
			else
				kind = 0.0f;

			if (!playEvent)
				continue;

			const float flags = note.critical ? 1.0f : 0.0f;
			const float time = accumulateDuration(note.tick, TICKS_PER_BEAT, gContext.score.tempoChanges);
			const float center = Engine::getNoteCenter(note);
			events.push_back({ time, center, static_cast<float>(note.width), kind, flags, -1.0f, 1.0f });

			if (note.getType() == NoteType::Hold)
			{
				const HoldNote& hold = gContext.score.holdNotes.at(note.ID);
				if (!hold.isGuide() && hold.startType == HoldNoteType::Normal)
				{
					const Note& endNote = gContext.score.notes.at(hold.end);
					events.push_back({
						time, center, static_cast<float>(note.width), 5.0f, flags,
						accumulateDuration(endNote.tick, TICKS_PER_BEAT, gContext.score.tempoChanges),
						1.0f });
				}
			}
		}

		std::stable_sort(events.begin(), events.end(), [](const std::array<float, 7>& a, const std::array<float, 7>& b) {
			if (a[0] == b[0]) return a[1] < b[1];
			return a[0] < b[0];
		});

		gHitEvents.reserve(events.size() * 7);
		for (const auto& e : events)
			for (float v : e)
				gHitEvents.push_back(v);
	}

	// Combo timeline: every judged note plus the hold half-beat ticks (the
	// tick marks a hold adds to combo while held), matching MMW's HUD.
	std::vector<float> gComboTimes;

	void calculateComboTimes()
	{
		using namespace MikuMikuWorld;
		gComboTimes.clear();
		if (gContext.score.tempoChanges.empty())
			return;

		std::unordered_map<int, HoldStepType> holdStepTypesById;
		for (const auto& [holdId, hold] : gContext.score.holdNotes)
		{
			(void)holdId;
			for (const auto& step : hold.steps)
				holdStepTypesById.emplace(step.ID, step.type);
		}

		std::unordered_set<std::string> seen;
		std::vector<float> times;

		for (const auto& [id, note] : gContext.score.notes)
		{
			(void)id;
			if (note.getType() == NoteType::Hold)
			{
				auto it = gContext.score.holdNotes.find(note.ID);
				if (it == gContext.score.holdNotes.end()) continue;
				if (it->second.isGuide() || it->second.startType != HoldNoteType::Normal) continue;
			}
			else if (note.getType() == NoteType::HoldMid || note.getType() == NoteType::HoldEnd)
			{
				auto it = gContext.score.holdNotes.find(note.parentID);
				if (it == gContext.score.holdNotes.end()) continue;
				const HoldNote& hold = it->second;
				if (hold.isGuide()) continue;
				if (note.getType() == NoteType::HoldEnd && hold.endType != HoldNoteType::Normal) continue;
				if (note.getType() == NoteType::HoldMid)
				{
					auto sIt = holdStepTypesById.find(note.ID);
					if (sIt != holdStepTypesById.end() && sIt->second == HoldStepType::Hidden) continue;
				}
			}

			const std::string key =
				std::to_string(static_cast<int>(note.getType())) + "|" +
				std::to_string(note.parentID) + "|" +
				std::to_string(note.tick) + "|" +
				std::to_string(note.lane) + "|" +
				std::to_string(note.width) + "|" +
				(note.critical ? "1" : "0") + (note.friction ? "1" : "0") +
				(note.isFlick() ? "1" : "0");
			if (!seen.insert(key).second) continue;

			times.push_back(accumulateDuration(note.tick, TICKS_PER_BEAT, gContext.score.tempoChanges));
		}

		constexpr int halfBeat = TICKS_PER_BEAT / 2;
		std::unordered_set<std::string> seenBeats;
		for (const auto& [holdId, hold] : gContext.score.holdNotes)
		{
			if (hold.isGuide()) continue;
			const Note& start = gContext.score.notes.at(holdId);
			const Note& end = gContext.score.notes.at(hold.end);

			int t = start.tick + halfBeat;
			if (t % halfBeat) t -= t % halfBeat;

			int endTick = end.tick;
			if (endTick % halfBeat) endTick += halfBeat - endTick % halfBeat;

			for (; t < endTick; t += halfBeat)
			{
				const std::string key = std::to_string(holdId) + "|" + std::to_string(t);
				if (!seenBeats.insert(key).second) continue;
				times.push_back(accumulateDuration(t, TICKS_PER_BEAT, gContext.score.tempoChanges));
			}
		}

		std::sort(times.begin(), times.end());
		gComboTimes = std::move(times);
	}
}

extern "C"
{
	EMSCRIPTEN_KEEPALIVE void mmw_reset()
	{
		setupCamera();
		MikuMikuWorld::ResourceManager::removeAllParticleEffects();
		MikuMikuWorld::ResourceManager::textures.clear();
		MikuMikuWorld::ResourceManager::spriteTransforms.clear();
		gContext = MikuMikuWorld::ScoreContext{};
		gLoaded = false;
		gChartEndSec = 0.0f;
		gQuadBuffer.clear();
	}

	// Register the effect particle atlas so EffectView can reference it.
	EMSCRIPTEN_KEEPALIVE int mmw_add_texture(const char* name, int width, int height)
	{
		int id = static_cast<int>(MikuMikuWorld::ResourceManager::textures.size());
		MikuMikuWorld::ResourceManager::addTexture(
			MikuMikuWorld::Texture(name ? name : "", width, height, id));
		return id;
	}

	EMSCRIPTEN_KEEPALIVE int mmw_add_texture_with_sprites(const char* name, int width, int height, const char* spriteText)
	{
		int id = static_cast<int>(MikuMikuWorld::ResourceManager::textures.size());
		MikuMikuWorld::Texture texture(name ? name : "", width, height, id);
		if (spriteText)
			texture.readSpritesFromString(spriteText);
		return MikuMikuWorld::ResourceManager::addTexture(std::move(texture));
	}

	EMSCRIPTEN_KEEPALIVE void mmw_set_note_skin(const char* name, int notes, int longNote, int touchLine)
	{
		MikuMikuWorld::noteSkins.add(name ? name : "default", notes, longNote, touchLine);
		MikuMikuWorld::config.notesSkin = 0;
	}

	EMSCRIPTEN_KEEPALIVE int mmw_load_transforms(const char* text)
	{
		try
		{
			MikuMikuWorld::ResourceManager::loadTransformsFromString(text ? text : "");
			return 1;
		}
		catch (...)
		{
			return 0;
		}
	}

	EMSCRIPTEN_KEEPALIVE int mmw_load_effect(const char* name, const char* json)
	{
		if (!name || !json) return 0;
		return MikuMikuWorld::ResourceManager::loadParticleEffectFromString(name, json) > 0 ? 1 : 0;
	}

	// Swap the effect profile: clear the loaded particle definitions, let JS
	// upload the new set via mmw_load_effect, then rebuild the effect pools.
	EMSCRIPTEN_KEEPALIVE void mmw_begin_effect_reload()
	{
		MikuMikuWorld::ResourceManager::removeAllParticleEffects();
	}

	EMSCRIPTEN_KEEPALIVE void mmw_end_effect_reload()
	{
		gContext.scorePreviewDrawData.effectView.reset();
		gContext.scorePreviewDrawData.effectView.init();
	}

	EMSCRIPTEN_KEEPALIVE void mmw_set_config(
		float noteSpeed, int mirror, float holdAlpha, float guideAlpha,
		float stageCover, float stageOpacity, int flickAnimation, int holdAnimation, int simultaneousLine)
	{
		MikuMikuWorld::config.pvNoteSpeed = noteSpeed;
		MikuMikuWorld::config.pvMirrorScore = mirror != 0;
		MikuMikuWorld::config.pvHoldAlpha = holdAlpha;
		MikuMikuWorld::config.pvGuideAlpha = guideAlpha;
		MikuMikuWorld::config.pvStageCover = stageCover;
		MikuMikuWorld::config.pvStageOpacity = stageOpacity;
		MikuMikuWorld::config.pvFlickAnimation = flickAnimation != 0;
		MikuMikuWorld::config.pvHoldAnimation = holdAnimation != 0;
		MikuMikuWorld::config.pvSimultaneousLine = simultaneousLine != 0;
		if (gLoaded)
		{
			gContext.scorePreviewDrawData.noteSpeed = noteSpeed;
			gContext.scorePreviewDrawData.calculateDrawData(gContext.score);
		}
	}

	EMSCRIPTEN_KEEPALIVE int mmw_load_sus(const char* susText, float noteSpeed, int mirror)
	{
		if (!susText) return 0;
		try
		{
			MikuMikuWorld::config.pvNoteSpeed = noteSpeed > 0 ? noteSpeed : 10.5f;
			MikuMikuWorld::config.pvMirrorScore = mirror != 0;

			MikuMikuWorld::SusParser parser;
			MikuMikuWorld::SUS sus = parser.parseText(susText);
			gContext.score = MikuMikuWorld::webSusToScore(sus);
			gContext.currentTime = 0.0f;
			gContext.currentTick = 0;

			gContext.scorePreviewDrawData.noteSpeed = MikuMikuWorld::config.pvNoteSpeed;
			gContext.scorePreviewDrawData.calculateDrawData(gContext.score);
			gContext.scorePreviewDrawData.effectView.init();

			gChartEndSec = MikuMikuWorld::accumulateDuration(
				gContext.scorePreviewDrawData.maxTicks, MikuMikuWorld::TICKS_PER_BEAT,
				gContext.score.tempoChanges);
			calculateHitEvents();
			calculateComboTimes();
			gLastRenderTime = -1.0e30f;
			gLoaded = true;
			return 1;
		}
		catch (...)
		{
			gLoaded = false;
			return 0;
		}
	}

	EMSCRIPTEN_KEEPALIVE int mmw_render(float timeSec)
	{
		if (!gLoaded) return 0;

		// Seeking/looping backwards: drop in-flight particles so old VFX don't
		// linger on the lane.
		if (timeSec + 0.001f < gLastRenderTime)
		{
			gContext.scorePreviewDrawData.effectView.reset();
		}
		gLastRenderTime = timeSec;

		gContext.currentTime = timeSec;
		gContext.currentTick = MikuMikuWorld::accumulateTicks(
			timeSec, MikuMikuWorld::TICKS_PER_BEAT, gContext.score.tempoChanges);

		gContext.scorePreviewDrawData.effectView.update(gContext);
		gContext.scorePreviewDrawData.effectView.updateEffects(gContext, gCamera, timeSec);

		setupEffectRenderer();
		gRenderer.clear();
		MikuMikuWorld::WebPreview::drawStage(&gRenderer);
		MikuMikuWorld::WebPreview::drawLines(gContext, &gRenderer);
		MikuMikuWorld::WebPreview::drawHoldCurves(gContext, &gRenderer);
		gContext.scorePreviewDrawData.effectView.drawUnderNoteEffects(&gRenderer, timeSec);
		MikuMikuWorld::WebPreview::drawHoldTicks(gContext, &gRenderer);
		MikuMikuWorld::WebPreview::drawNotes(gContext, &gRenderer);
		gContext.scorePreviewDrawData.effectView.drawEffects(&gRenderer, timeSec);
		packEffectQuads();
		return static_cast<int>(gRenderer.commands.size());
	}

	EMSCRIPTEN_KEEPALIVE const float* mmw_quad_buffer()
	{
		return gQuadBuffer.empty() ? nullptr : gQuadBuffer.data();
	}

	EMSCRIPTEN_KEEPALIVE void mmw_set_effect_aspect(float aspect)
	{
		if (aspect > 0.0f)
			gEffectAspect = aspect;
	}



	EMSCRIPTEN_KEEPALIVE int mmw_quad_count()
	{
		return static_cast<int>(gRenderer.commands.size());
	}

	EMSCRIPTEN_KEEPALIVE float mmw_chart_end_sec()
	{
		return gChartEndSec;
	}

	EMSCRIPTEN_KEEPALIVE int mmw_note_count()
	{
		return static_cast<int>(gContext.score.notes.size());
	}

	EMSCRIPTEN_KEEPALIVE int mmw_hit_event_count()
	{
		return static_cast<int>(gHitEvents.size() / 7);
	}

	EMSCRIPTEN_KEEPALIVE const float* mmw_hit_event_buffer()
	{
		return gHitEvents.empty() ? nullptr : gHitEvents.data();
	}

	EMSCRIPTEN_KEEPALIVE int mmw_combo_count()
	{
		return static_cast<int>(gComboTimes.size());
	}

	EMSCRIPTEN_KEEPALIVE const float* mmw_combo_buffer()
	{
		return gComboTimes.empty() ? nullptr : gComboTimes.data();
	}

	EMSCRIPTEN_KEEPALIVE const char* mmw_title()
	{
		return gContext.score.metadata.title.c_str();
	}

	EMSCRIPTEN_KEEPALIVE const char* mmw_artist()
	{
		return gContext.score.metadata.artist.c_str();
	}

	EMSCRIPTEN_KEEPALIVE const char* mmw_designer()
	{
		return gContext.score.metadata.author.c_str();
	}
}
