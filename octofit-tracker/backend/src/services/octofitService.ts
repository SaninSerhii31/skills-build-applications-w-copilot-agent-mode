import mongoose from 'mongoose';
import { Activity, Team, User, Workout } from '../models/index.js';

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && mongoose.isValidObjectId(value);
}

export async function listActivities() {
  return Activity.find().lean();
}

export async function createActivity(input: unknown) {
  if (!input || typeof input !== 'object') throw httpError(400, 'Activity data is required');
  const body = input as { userId?: unknown; teamId?: unknown; type?: unknown; minutes?: unknown };
  if (!isObjectId(body.userId) || !isObjectId(body.teamId)) {
    throw httpError(400, 'A valid userId and teamId are required');
  }
  if (typeof body.type !== 'string' || !body.type.trim()) throw httpError(400, 'Activity type is required');
  if (typeof body.minutes !== 'number' || !Number.isFinite(body.minutes) || body.minutes <= 0) {
    throw httpError(400, 'Minutes must be a positive number');
  }
  const [user, team] = await Promise.all([
    User.findById(body.userId),
    Team.findById(body.teamId),
  ]);
  if (!user) throw httpError(404, 'User not found');
  if (!team) throw httpError(404, 'Team not found');

  return Activity.create({
    user: user._id,
    team: team._id,
    type: body.type.trim(),
    minutes: body.minutes,
    points: body.minutes,
    occurredAt: new Date(),
  });
}

export async function listTeams() {
  return Team.find().lean();
}

export async function createTeam(input: unknown) {
  if (!input || typeof input !== 'object') throw httpError(400, 'Team data is required');
  const body = input as { name?: unknown; mascot?: unknown; members?: unknown };
  if (typeof body.name !== 'string' || !body.name.trim()) throw httpError(400, 'Team name is required');
  if (typeof body.mascot !== 'string' || !body.mascot.trim()) throw httpError(400, 'Team mascot is required');

  let members: mongoose.Types.ObjectId[] = [];
  if (body.members !== undefined) {
    if (!Array.isArray(body.members)) throw httpError(400, 'Team members must be an array');
    if (!body.members.every(isObjectId)) throw httpError(400, 'Every team member must have a valid ID');
    members = body.members.map((id) => new mongoose.Types.ObjectId(id));
  }
  if (members.length) {
    const memberCount = await User.countDocuments({ _id: { $in: members } });
    if (memberCount !== members.length) throw httpError(404, 'One or more team members were not found');
  }
  const team = await Team.create({ name: body.name.trim(), mascot: body.mascot.trim(), members });
  if (members.length) {
    await User.updateMany({ _id: { $in: members } }, { $set: { team: team._id } });
  }
  return team;
}

export async function getLeaderboard() {
  const entries = await Activity.aggregate([
    { $group: { _id: '$team', totalPoints: { $sum: '$points' } } },
    { $lookup: { from: 'teams', localField: '_id', foreignField: '_id', as: 'team' } },
    { $unwind: '$team' },
    { $sort: { totalPoints: -1, 'team.name': 1 } },
  ]);
  return entries.map((entry, index) => ({
    teamName: entry.team.name,
    totalPoints: entry.totalPoints,
    rank: index + 1,
  }));
}

export async function suggestWorkouts(userEmail: string) {
  const user = await User.findOne({ email: userEmail }).lean();
  if (!user) throw httpError(404, 'User not found');

  const recent = await Activity.find({ user: user._id }).sort({ occurredAt: -1 }).limit(1).lean();
  const activityFocus: Record<string, string> = {
    run: 'endurance',
    walk: 'mobility',
    cycle: 'endurance',
    strength: 'strength',
  };
  const recentFocus = recent[0] ? activityFocus[String(recent[0].type).toLowerCase()] : undefined;
  const desiredFocus = recentFocus ?? (typeof user.fitnessGoal === 'string' ? user.fitnessGoal : undefined);
  const workouts = await Workout.find().lean();
  const ranked = desiredFocus
    ? workouts.sort((a, b) => Number(b.focus === desiredFocus) - Number(a.focus === desiredFocus))
    : workouts;
  if (!ranked.length) return [];

  const focus = desiredFocus ?? ranked[0].focus;
  const reason = recent[0]
    ? `Based on your recent ${recent[0].type} activity and ${user.fitnessGoal} goal`
    : `Based on your ${user.fitnessGoal} goal`;
  return ranked.map((workout) => ({
    ...workout,
    reason: workout.focus === focus ? reason : `A supplemental workout for your ${user.fitnessGoal} goal`,
  }));
}

export { User };
