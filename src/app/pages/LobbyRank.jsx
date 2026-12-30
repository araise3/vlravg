import {PARTY_LABELS,setLobbyRankPartySize} from '@/engine/core.mjs';
import {useEngine} from '@/app/hooks.js';
import {EmptyState,PageHeading,PartySizeFilter,PlacementToggle,TableSection} from '@/app/shared.jsx';
import {PerformanceTable} from '@/app/pages/Duos.jsx';
import {LobbyCharts} from '@/app/pages/LobbyCharts.jsx';

export function LobbyRankPage(){
  const s=useEngine();
  const ready=s.analysisState==='ready';
  const hasRanks=ready&&s.allMatches.length>0&&s.lobbyRankData.length>0;
  const showFilters=ready&&s.statMatches.some(m=>m.myStats&&m.avgRank!=null&&Math.round(m.avgRank)>=3);
  const empty=s.analysisState==='loading'?'Loading this player’s matches…':ready
    ?(s.lobbyRankPartySize&&s.lobbyRankFilteredMatchCount===0
      ?`No ${PARTY_LABELS[s.lobbyRankPartySize]||s.lobbyRankPartySize+'-Stack'} matches found for these filters.`
      :s.allMatches.length?'No rank breakdown available for these filters. Try another act or include placements.':'No matches found for this season. Try another act.')
    :'Search for a player above to explore their rank breakdown.';
  return (
    <main aria-labelledby="lobby-rank-title" className="space-y-6">
      <PageHeading id="lobby-rank-title" title="Lobby Rank"/>
      {showFilters&&(
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PartySizeFilter value={s.lobbyRankPartySize} available={s.partySizeAvailability['lobby-rank-party-size']} onChange={setLobbyRankPartySize}/>
          <PlacementToggle/>
        </div>
      )}
      {hasRanks&&<TableSection label="Performance by lobby rank"><PerformanceTable id="sg-rank-overview" rows={s.lobbyRankData}/></TableSection>}
      {hasRanks&&<LobbyCharts s={s}/>}
      {!hasRanks&&s.analysisState!=='error'&&<EmptyState loading={s.analysisState==='loading'}>{empty}</EmptyState>}
    </main>
  );
}
