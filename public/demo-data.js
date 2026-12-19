// Sample year so judges can try every feature in seconds.
// Includes [private] blocks to show they never reach the AI.

export const DEMO_JOURNAL = `2026-01-05 New year, new team lead role. Excited but nervous. Goal: ship the payments revamp by June.
2026-01-19 Good week. Felt focused, did a workout three mornings. Team is energized about the roadmap.
2026-02-02 Hiring two engineers. Interviews ate most of my week, I'm tired by Thursday every week now.
2026-02-16 Weekend trip to Pondicherry with friends. Rested and happy, phone off for two days.
2026-03-03 Deadline moved up by a month. Overtime every night this week, feeling overwhelmed.
2026-03-17 Exhausted. Skipped the gym for three weeks. Argument with design about scope, frustrated.
[private]2026-03-24 Doctor said my blood pressure is high and I need to sleep more. Haven't told anyone.[/private]
2026-03-30 Shipped phase one at 2am. Proud but drained, no sleep the night before.
2026-04-12 Took a long weekend, slept a lot. Feeling calm again. Started reading before bed.
2026-04-28 Started running with a group on Sundays. 5k done! Feels great.
2026-05-10 Quarterly review went well, manager said my planning improved. Grateful.
2026-05-25 Too many meetings, my calendar has no free blocks. Felt behind on actual work.
2026-06-08 Payments revamp launched. Celebrated with the team. Huge win.
2026-06-20 New manager joined after reorg. Uncertain about priorities, a bit anxious.
2026-07-06 Settled with the new manager, weekly 1:1s are helping. Focused and productive.
2026-07-21 Ran a 10k. Running is the habit that stuck this year.
2026-08-04 Big incident in production, on call all weekend. Stressed and sick of the pager.
2026-08-18 Second incident in two weeks. Overtime again, skipped runs, lonely evenings.
[private]2026-08-22 Fight with my partner about never being home. We need to talk properly.[/private]
2026-09-01 Wrote the incident retro. Proposed an on-call rotation fix, team agreed. Feels like a win.
2026-09-15 Mentoring two juniors, really enjoying it. Fun to see them grow.
2026-10-03 Diwali break with family. Relaxed, grateful, no laptop.
2026-10-20 Planning season again, lots of pressure from leadership on next year's numbers.
2026-11-07 Started saying no to optional meetings. Calendar is lighter, more focused time.
2026-11-22 Promotion conversation went well, but I worry I'm too dependent on overtime to deliver.
2026-12-10 Year almost done. Tired but proud. Want next year to be calmer and healthier.`;

export const DEMO_EXPENSES = `date,category,amount,note
2026-01-14,food delivery,1800,late dinners
2026-02-11,travel,9500,Pondicherry trip
2026-03-05,food delivery,4200,overtime dinners
2026-03-19,food delivery,5100,overtime dinners
2026-03-28,shopping,7800,stress shopping
2026-04-29,fitness,2500,running shoes
2026-05-15,books,1200,reading
2026-06-09,food,3500,launch celebration
2026-08-06,food delivery,4600,incident weekend
2026-08-19,food delivery,3900,late nights
2026-08-25,shopping,8200,impulse gadget
2026-10-04,travel,12000,Diwali trip home
2026-11-12,fitness,3000,running club fee`;

export const DEMO_CALENDAR = `BEGIN:VCALENDAR
BEGIN:VEVENT
DTSTART:20260310T090000Z
DTEND:20260310T190000Z
SUMMARY:Phase one crunch - war room
END:VEVENT
BEGIN:VEVENT
DTSTART:20260520T040000Z
DTEND:20260520T120000Z
SUMMARY:Back-to-back meetings (planning, syncs, reviews)
END:VEVENT
BEGIN:VEVENT
DTSTART:20260527T040000Z
DTEND:20260527T110000Z
SUMMARY:Back-to-back meetings (stakeholder reviews)
END:VEVENT
BEGIN:VEVENT
DTSTART:20260802T000000Z
DTEND:20260803T000000Z
SUMMARY:On-call incident response
END:VEVENT
BEGIN:VEVENT
DTSTART:20261105T090000Z
DTEND:20261105T110000Z
SUMMARY:Focus block - no meetings
END:VEVENT
BEGIN:VEVENT
CLASS:PRIVATE
DTSTART:20260326T050000Z
DTEND:20260326T060000Z
SUMMARY:Cardiologist follow-up
END:VEVENT
END:VCALENDAR`;

export const DEMO_JOURNAL_2025 = `2025-01-12 Joined the payments team as a senior engineer. Excited, lots to learn.
2025-02-20 Shipped my first feature. Proud. Team lunch to celebrate.
2025-04-05 Long nights before the audit deadline. Tired and stressed.
2025-05-18 Trip to Coorg with family. Rested, phone off.
2025-07-09 Mentoring an intern, really enjoying it.
2025-08-27 Burned out after back-to-back releases. Skipped workouts all month.
2025-10-22 Diwali at home, relaxed and grateful.
2025-12-15 Promoted to team lead from January. Nervous but happy.`;
