#pragma once
#include <random>
#include "Score.h"
#include "Math.h"
#include "EffectView.h"

namespace MikuMikuWorld
{
	struct Score;
	struct Note;
	struct ScoreContext;
}

namespace MikuMikuWorld::Engine
{
	struct DrawingNote
	{
		int refID;
		Range visualTime;
	};

	struct DrawingLine
	{
		Range xPos;
		Range visualTime;
	};

	struct DrawingHoldTick
	{
		int refID;
		float center;
		Range visualTime;
	};

	struct DrawingHoldSegment
	{
		int endID;
		EaseType ease;
		bool isGuide;
		ptrdiff_t tailStepIndex;
		double headTime, tailTime;
		float headLeft, headRight;
		float tailLeft, tailRight;
		float startTime, endTime;
		double activeTime;

		// Cached at build time (std::map nodes are stable), so the render loop
		// doesn't do map lookups for the hold's start note / HoldNote each frame.
		const Note* startNote{ nullptr };
		const HoldNote* hold{ nullptr };
		bool startNormal{ false };
		double totalJoints{ 1.0 };
	};

	struct DrawingNoteTime
	{
		int refID;
		int tick;
		int endTick;
		int lane;
		float time;
		float endTime;
	};

	class SortedDrawingNotesList
	{
	public:
		void add(DrawingNoteTime note);
		void add(const Note& note, const Score& score);
		void add(const HoldNote& hold, const Score& score);
		void clear();
		void reserve(size_t capacity);

		void explicitSort();

		// Reuses an internal buffer: returns indices of notes whose [tick,endTick]
		// overlaps [from,to]. O(log n + k + longNotesBeforeWindow) per call.
		const std::vector<int>& getTickRange(int from, int to) const;

		const std::vector<DrawingNoteTime>& getView() const;

	private:
		int binarySearch(int targetTick) const;
		std::vector<DrawingNoteTime> notes;

		// Indices of long notes (endTick != tick), ascending. Lets getTickRange
		// pick up holds that started before the window without rescanning notes.
		std::vector<int> longNoteIndices;
		mutable std::vector<int> tickRangeBuffer;
	};

	struct DrawData
	{
		float noteSpeed;
		int maxTicks;
		std::vector<DrawingNote> drawingNotes;
		std::vector<DrawingLine> drawingLines;
		std::vector<DrawingHoldTick> drawingHoldTicks;
		std::vector<DrawingHoldSegment> drawingHoldSegments;

		// Indices into drawingNotes sorted by visualTime.max (= scaled target
		// time). Lets the renderer visit only the visible time window instead of
		// scanning every note each frame. drawingNoteWindow is the scratch list
		// (kept in source order) for the current frame.
		std::vector<int> drawingNoteOrder;
		mutable std::vector<int> drawingNoteWindow;

		SortedDrawingNotesList notesList;
		Effect::EffectView effectView;

		void clear();
		void calculateDrawData(Score const& score);
	};
}