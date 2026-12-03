/**
 * ==========================================================================
 * PARQUÉS TRACKER - MÓDULO DE ESTADÍSTICAS, SOPLADOS Y PENITENCIAS ($200)
 * ==========================================================================
 * Procesa el historial de jugadas (bajas y soplados) para calcular
 * clasificaciones, penitencias acumuladas ($200 c/u), pozo total,
 * matriz de rivalidades, títulos especiales y exportación a WhatsApp.
 */

const PENALTY_VALUE = 200;

class StatsManager {
  /**
   * Formatea un valor en pesos colombianos / moneda local (ej: $1.200)
   */
  static formatMoney(amount) {
    const num = Number(amount) || 0;
    return '$' + num.toLocaleString('es-CO');
  }

  /**
   * Calcula las estadísticas agregadas para cada jugador a partir del historial.
   * @param {Array} players - Lista de jugadores activos
   * @param {Array} history - Lista cronológica de eventos { id, type, killerId, victimId, penaltyAmount, timestamp }
   */
  static compute(players, history) {
    const statsMap = {};

    players.forEach(p => {
      statsMap[p.id] = {
        player: p,
        kills: 0,
        deaths: 0,
        soplados: 0,
        penitencias: 0,
        totalPagado: 0,
        net: 0, // kills - deaths
        victims: {}, // { [victimId]: count }
        killers: {}  // { [killerId]: count }
      };
    });

    history.forEach(event => {
      const type = event.type || 'kill';
      const penalty = Number(event.penaltyAmount) || PENALTY_VALUE;
      const { killerId, victimId } = event;

      if (type === 'soplado') {
        if (statsMap[victimId]) {
          statsMap[victimId].soplados += 1;
          statsMap[victimId].penitencias += 1;
          statsMap[victimId].totalPagado += penalty;
        }
      } else {
        if (statsMap[killerId]) {
          statsMap[killerId].kills += 1;
          statsMap[killerId].victims[victimId] = (statsMap[killerId].victims[victimId] || 0) + 1;
        }
        if (statsMap[victimId]) {
          statsMap[victimId].deaths += 1;
          statsMap[victimId].penitencias += 1;
          statsMap[victimId].totalPagado += penalty;
          statsMap[victimId].killers[killerId] = (statsMap[victimId].killers[killerId] || 0) + 1;
        }
      }
    });

    // Calcular diferenciales
    Object.values(statsMap).forEach(s => {
      s.net = s.kills - s.deaths;
    });

    return statsMap;
  }

  /**
   * Calcula el pozo total acumulado en la mesa (suma de todas las penitencias).
   */
  static getTotalPot(statsMap) {
    return Object.values(statsMap).reduce((sum, s) => sum + s.totalPagado, 0);
  }

  /**
   * Genera el ranking ordenado por mayor número de bajas y menor número de penitencias.
   */
  static getLeaderboard(statsMap) {
    return Object.values(statsMap).sort((a, b) => {
      if (b.kills !== a.kills) return b.kills - a.kills;
      if (a.penitencias !== b.penitencias) return a.penitencias - b.penitencias;
      return b.net - a.net;
    });
  }

  /**
   * Calcula los premios especiales de la partida.
   */
  static getAwards(statsMap, history) {
    const playersStats = Object.values(statsMap);
    if (playersStats.length === 0 || history.length === 0) return [];

    const awards = [];

    // 1. 👑 El Verdugo (Más Bajas)
    const topKiller = [...playersStats].sort((a, b) => b.kills - a.kills)[0];
    if (topKiller && topKiller.kills > 0) {
      awards.push({
        icon: '👑',
        title: 'El Verdugo',
        player: topKiller.player,
        highlight: `${topKiller.kills} bajas causadas`,
        desc: 'El jugador más letal de la mesa. Nadie estuvo a salvo de sus fichas.'
      });
    }

    // 2. 💸 El Patrocinador (Más dinero pagado en penitencias)
    const topPayer = [...playersStats].sort((a, b) => b.totalPagado - a.totalPagado)[0];
    if (topPayer && topPayer.totalPagado > 0) {
      awards.push({
        icon: '💸',
        title: 'El Patrocinador',
        player: topPayer.player,
        highlight: `${this.formatMoney(topPayer.totalPagado)} (${topPayer.penitencias} penitencias)`,
        desc: `El que más ha aportado al pozo: ${topPayer.deaths} muerte(s) y ${topPayer.soplados} soplado(s).`
      });
    }

    // 3. 💨 El Distraído (Más veces soplado)
    const topSoplado = [...playersStats].sort((a, b) => b.soplados - a.soplados)[0];
    if (topSoplado && topSoplado.soplados > 0) {
      awards.push({
        icon: '💨',
        title: 'El Distraído',
        player: topSoplado.player,
        highlight: `${topSoplado.soplados} vez/veces soplado`,
        desc: 'Perdonó la vida cuando tenía que matar y le tocó pagar penitencia.'
      });
    }

    // 4. 🪦 La Piñata (Más Muertes recibidas)
    const mostDeaths = [...playersStats].sort((a, b) => b.deaths - a.deaths)[0];
    if (mostDeaths && mostDeaths.deaths > 0) {
      awards.push({
        icon: '🪦',
        title: 'La Piñata',
        player: mostDeaths.player,
        highlight: `${mostDeaths.deaths} muertes sufridas`,
        desc: 'El cliente favorito de la cárcel. Sus fichas recorrieron más veces el camino de regreso que la meta.'
      });
    }

    // 5. ⚡ Némesis / Mayor Encono Personal (quién mató más a quién)
    let maxRivalry = { killer: null, victim: null, count: 0 };
    playersStats.forEach(killerStats => {
      Object.entries(killerStats.victims).forEach(([vicId, count]) => {
        if (count > maxRivalry.count) {
          const victimObj = playersStats.find(p => p.player.id === vicId);
          if (victimObj) {
            maxRivalry = {
              killer: killerStats.player,
              victim: victimObj.player,
              count
            };
          }
        }
      });
    });

    if (maxRivalry.count >= 2) {
      awards.push({
        icon: '⚡',
        title: 'Rivalidad Mortal (Némesis)',
        player: maxRivalry.killer,
        highlight: `${maxRivalry.killer.name} mató a ${maxRivalry.victim.name} ${maxRivalry.count} veces`,
        desc: 'Una obsesión personal. Entre estos dos hubo cuentas pendientes en cada tiro de dados.'
      });
    }

    // 6. 🛡️ El Intocable (Menos penitencias sufridas)
    const leastPenalties = [...playersStats].sort((a, b) => a.penitencias - b.penitencias)[0];
    if (leastPenalties && leastPenalties.penitencias < (topPayer ? topPayer.penitencias : 1)) {
      awards.push({
        icon: '🛡️',
        title: 'El Intocable',
        player: leastPenalties.player,
        highlight: `Solo ${this.formatMoney(leastPenalties.totalPagado)} pagados`,
        desc: 'Maestro del esquive, los seguros y la concentración en la mesa.'
      });
    }

    return awards;
  }

  /**
   * Genera el desglose de víctimas para cada jugador ("Quién mató a quién").
   */
  static getRivalryBreakdown(statsMap) {
    return Object.values(statsMap).map(item => {
      const victimsList = Object.entries(item.victims).map(([vicId, count]) => {
        const victimStat = statsMap[vicId];
        return {
          victim: victimStat ? victimStat.player : { name: 'Desconocido', colorId: 'gray' },
          count
        };
      }).sort((a, b) => b.count - a.count);

      return {
        player: item.player,
        totalKills: item.kills,
        soplados: item.soplados,
        totalPagado: item.totalPagado,
        victims: victimsList
      };
    });
  }

  /**
   * Genera un texto estilizado para enviar por WhatsApp o redes.
   */
  static generateShareText(statsMap, history, matchDuration) {
    const leaderboard = this.getLeaderboard(statsMap);
    const awards = this.getAwards(statsMap, history);
    const totalPot = this.getTotalPot(statsMap);
    const totalKills = history.filter(e => (e.type || 'kill') === 'kill').length;
    const totalSoplados = history.filter(e => e.type === 'soplado').length;

    let text = `🎲 *PARQUÉS - RESUMEN DE PARTIDA* 🎲\n`;
    text += `⏱️ Duración: ${matchDuration} | ⚔️ Bajas: ${totalKills} | 💨 Soplados: ${totalSoplados}\n`;
    text += `💰 *Pozo Total en Penitencias:* ${this.formatMoney(totalPot)}\n\n`;

    text += `🏆 *TABLA DE POSICIONES Y PAGOS:*\n`;
    leaderboard.forEach((item, idx) => {
      const medals = ['🥇', '🥈', '🥉', '🔹', '🔹', '🔹'];
      const medal = medals[idx] || '🔹';
      text += `${medal} *${item.player.name}* (${item.player.colorName}): ${item.kills} bajas | ${item.deaths} muertes | ${item.soplados} soplados | 💰 ${this.formatMoney(item.totalPagado)}\n`;
    });

    if (awards.length > 0) {
      text += `\n🎖️ *TÍTULOS DE LA PARTIDA:*\n`;
      awards.forEach(a => {
        text += `${a.icon} *${a.title}*: ${a.player.name} - ${a.highlight}\n`;
      });
    }

    text += `\n⚔️ _Partida registrada con Parqués Tracker_`;
    return text;
  }
}

window.StatsManager = StatsManager;
window.PENALTY_VALUE = PENALTY_VALUE;
