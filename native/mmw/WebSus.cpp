#include "SUS.h"
#include "Note.h"
#include "Score.h"
#include "NoteTypes.h"
#include <unordered_map>
#include <unordered_set>
#include <map>
#include <vector>
#include <string>
#include <algorithm>
#include <cmath>
namespace MikuMikuWorld {
static std::string susNoteKey(const SUSNote& note) { return std::to_string(note.tick) + "-" + std::to_string(note.lane); }
static std::string susNoteKey(const Note& note) { return std::to_string(note.tick) + "-" + std::to_string(note.lane); }
	static std::pair<int, int> barLengthToFraction(float length, float fractionDenom)
	{
		int factor = 1;
		for (int i = 2; i < 10; ++i)
		{
			if (fmodf(factor * length, 1) == 0)
				return std::make_pair<int, int>(factor * length, std::pow(2, i));

			factor *= 2;
		}

		return std::pair<int, int>(4, 4);
	}

	Score webSusToScore(const SUS& sus)
	{
		ScoreMetadata metadata
		{
			sus.metadata.data.at("title"),
			sus.metadata.data.at("artist"),
			sus.metadata.data.at("designer"),
			"",
			"",
			sus.metadata.waveOffset * 1000 // seconds -> milliseconds
		};

		std::unordered_map<std::string, FlickType> flicks;
		std::unordered_set<std::string> criticals;
		std::unordered_set<std::string> stepIgnore;
		std::unordered_set<std::string> easeIns;
		std::unordered_set<std::string> easeOuts;
		std::unordered_set<std::string> slideKeys;
		std::unordered_set<std::string> frictions;
		std::unordered_set<std::string> hiddenHolds;

		for (const auto& slide : sus.slides)
		{
			for (const auto& note : slide)
			{
				switch (note.type)
				{
				case 1:
				case 2:
				case 3:
				case 5:
					slideKeys.insert(susNoteKey(note));
				}
			}
		}

		for (const auto& dir : sus.directionals)
		{
			const std::string key = susNoteKey(dir);
			switch (dir.type)
			{
			case 1:
				flicks.insert_or_assign(key, FlickType::Default);
				break;
			case 3:
				flicks.insert_or_assign(key, FlickType::Left);
				break;
			case 4:
				flicks.insert_or_assign(key, FlickType::Right);
				break;
			case 2:
				easeIns.insert(key);
				break;
			case 5:
			case 6:
				easeOuts.insert(key);
				break;
			default:
				break;
			}
		}

		for (const auto& tap : sus.taps)
		{
			const std::string key = susNoteKey(tap);
			switch (tap.type)
			{
			case 2:
				criticals.insert(key);
				break;
			case 3:
				stepIgnore.insert(key);
				break;
			case 5:
				frictions.insert(key);
				break;
			case 6:
				criticals.insert(key);
				frictions.insert(key);
				break;
			case 7:
				hiddenHolds.insert(key);
				break;
			case 8:
				hiddenHolds.insert(key);
				criticals.insert(key);
				break;
			default:
				break;
			}
		}

		std::map<int, Note> notes;
		std::map<int, HoldNote> holds;
		std::vector<SkillTrigger> skills;
		Fever fever{ -1, -1 };

		for (const auto& note : sus.taps)
		{
			if (note.type == 4)
			{
				skills.push_back(SkillTrigger{ nextSkillID++, note.tick });
			}
			else if (note.lane == 15 && note.width == 1)
			{
				if (note.type == 1)
					fever.startTick = note.tick;
				else if (note.type == 2)
					fever.endTick = note.tick;
			}
			else if (note.type == 7 || note.type == 8)
			{
				// Invisible slide tap point
				continue;
			}

			if (note.lane - 2 < MIN_LANE || note.lane - 2 > MAX_LANE)
				continue;

			const std::string key = susNoteKey(note);

			// Conflict with skip slide steps and hidden holds
			if (slideKeys.find(key) != slideKeys.end())
				continue;

			Note n(NoteType::Tap, note.tick, note.lane - 2, note.width);
			n.critical = criticals.find(key) != criticals.end();
			n.friction = frictions.find(key) != frictions.end();
			n.flick = flicks.find(key) != flicks.end() ? flicks[key] : FlickType::None;
			n.ID = nextID++;

			notes[n.ID] = n;
		}

		// Not the best way to handle this but it will do the job
		auto slideFillFunc = [&](const std::vector<std::vector<SUSNote>>& slides, bool isGuide)
			{
				for (const auto& slide : slides)
				{
					const std::string key = susNoteKey(slide[0]);

					auto start = std::find_if(slide.begin(), slide.end(),
						[](const SUSNote& a) { return a.type == 1 || a.type == 2; });

					if (start == slide.end() || slide.size() < 2)
						continue;

					bool critical = criticals.find(key) != criticals.end();

					HoldNote hold;
					int startID = nextID++;
					hold.steps.reserve(slide.size() - 2);

					for (const auto& note : slide)
					{
						const std::string key = susNoteKey(note);

						EaseType ease = EaseType::Linear;
						if (easeIns.find(key) != easeIns.end())
						{
							ease = EaseType::EaseIn;
						}
						else if (easeOuts.find(key) != easeOuts.end())
						{
							ease = EaseType::EaseOut;
						}

						switch (note.type)
						{
							// start
						case 1:
						{
							Note n(NoteType::Hold, note.tick, note.lane - 2, note.width);
							n.critical = critical;
							n.ID = startID;

							if (isGuide)
							{
								hold.startType = HoldNoteType::Guide;
							}
							else
							{
								n.friction = frictions.find(susNoteKey(note)) != frictions.end();
								hold.startType = hiddenHolds.find(susNoteKey(note)) != hiddenHolds.end() ? HoldNoteType::Hidden : HoldNoteType::Normal;
							}

							notes[n.ID] = n;
							hold.start = HoldStep{ n.ID, HoldStepType::Normal, ease };
						}
						break;
						// end
						case 2:
						{
							Note n(NoteType::HoldEnd, note.tick, note.lane - 2, note.width);
							n.critical = (critical ? true : (criticals.find(key) != criticals.end()));
							n.ID = nextID++;
							n.parentID = startID;

							if (isGuide)
							{
								hold.endType = HoldNoteType::Guide;
							}
							else
							{
								n.flick = flicks.find(key) != flicks.end() ? flicks[key] : FlickType::None;
								n.friction = frictions.find(susNoteKey(note)) != frictions.end();
								hold.endType = hiddenHolds.find(susNoteKey(note)) != hiddenHolds.end() ? HoldNoteType::Hidden : HoldNoteType::Normal;
							}

							notes[n.ID] = n;
							hold.end = n.ID;
						}
						break;
						// mid
						case 3:
						case 5:
						{
							Note n(NoteType::HoldMid, note.tick, note.lane - 2, note.width);
							n.critical = critical;
							n.friction = false;
							n.ID = nextID++;
							n.parentID = startID;

							if (n.friction)
								printf("Note at %d-%d is friction", n.tick, n.lane);

							HoldStepType type = note.type == 3 ? HoldStepType::Normal : HoldStepType::Hidden;
							if (stepIgnore.find(key) != stepIgnore.end())
								type = HoldStepType::Skip;

							notes[n.ID] = n;
							hold.steps.push_back(HoldStep{ n.ID, type, ease });
						}
						break;
						default:
							break;
						}
					}

					if (hold.start.ID == 0 || hold.end == 0)
						throw std::runtime_error("Invalid hold note");

					holds[startID] = hold;
				}
			};

		slideFillFunc(sus.slides, false);
		slideFillFunc(sus.guides, true);

		std::vector<Tempo> tempos;
		tempos.reserve(sus.bpms.size());
		for (const auto& tempo : sus.bpms)
			tempos.push_back(Tempo(tempo.tick, tempo.bpm));

		std::map<int, TimeSignature> timeSignatures;
		for (const auto& sign : sus.barlengths)
		{
			auto fraction = barLengthToFraction(sign.length, 4.0f);
			timeSignatures.insert(std::pair<int, TimeSignature>(sign.bar,
				TimeSignature{ sign.bar, fraction.first, fraction.second }));
		}

		std::vector<HiSpeedChange> hiSpeedChanges;
		hiSpeedChanges.reserve(sus.hiSpeeds.size());
		for (const auto& speed : sus.hiSpeeds)
			hiSpeedChanges.push_back({ speed.tick, speed.speed });

		std::sort(hiSpeedChanges.begin(), hiSpeedChanges.end(),
			[](const auto& a, const auto& b) { return a.tick < b.tick; });

		Score score;
		score.metadata = metadata;
		score.notes = notes;
		score.holdNotes = holds;
		score.tempoChanges = tempos;
		score.timeSignatures = timeSignatures;
		score.hiSpeedChanges = hiSpeedChanges;
		score.skills = skills;
		score.fever = fever;

		return score;
	}

}
