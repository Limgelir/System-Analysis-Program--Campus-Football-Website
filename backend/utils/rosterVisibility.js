// The roster row ID and playing roles are needed to identify a scorer or a card.
function matchPlayer(player) {
  return {
    id: player.id,
    player_name: player.player_name,
    gender: player.gender ?? null,
    jersey_number: player.jersey_number,
    is_captain: player.is_captain,
    is_goalkeeper: player.is_goalkeeper
  };
}

function teamPlayer(player) {
  return {
    ...matchPlayer(player),
    college: player.college,
    is_foreign: player.is_foreign,
    is_sports_training: player.is_sports_training,
    is_football_specialty: player.is_football_specialty
  };
}

function batchSummary(batch) {
  if (!batch) return null;
  const { id, team_id, season_id, version_no, effective_from, uploaded_at, player_count } = batch;
  return { id, team_id, season_id, version_no, effective_from, uploaded_at, player_count };
}

function refereeTeam({ manager_player_id, captain_player_id, ...team }) {
  return team;
}

function refereeRoster(result) {
  const team = refereeTeam(result.team);
  if (result.batches) return { team, batches: result.batches.map(batchSummary) };
  return { team, roster_batch: batchSummary(result.roster_batch), players: result.players.map(matchPlayer) };
}

module.exports = { matchPlayer, teamPlayer, refereeTeam, refereeRoster };
