var database = require("../../database/config");
var { resolverJanela, montarFiltroData } = require("../utils/janelaAnalise");

function normalizarPeriodo(janelaOuAno) {
    if (janelaOuAno && typeof janelaOuAno === "object" && "codigo" in janelaOuAno) {
        return janelaOuAno;
    }
    if (typeof janelaOuAno === "number" && Number.isInteger(janelaOuAno) && janelaOuAno > 0) {
        return {
            codigo: "1_ano",
            rotulo: String(janelaOuAno),
            inicio: `${janelaOuAno}-01-01`,
            fim: `${janelaOuAno + 1}-01-01`,
            ehAnoUnico: true
        };
    }
    return resolverJanela(janelaOuAno);
}

function obterInformativoRotas(idCompanhia, janelaOuAno) {
    let id = Number(idCompanhia);
    if (!Number.isInteger(id) || id <= 0) {
        return Promise.reject(new Error("ID da companhia inválido ou não informado."));
    }

    let periodo = normalizarPeriodo(janelaOuAno);
    let filtro = montarFiltroData("partida.dia", periodo);

    let sql = `
        SELECT
            CONCAT(
                COALESCE(NULLIF(TRIM(origem.iata), ''), NULLIF(TRIM(origem.icao), ''), NULLIF(TRIM(origem.nomeAeroporto), ''), NULLIF(TRIM(origem.municipio), ''), CONCAT('Aeroporto ', origem.idAeroporto)),
                ' - ',
                COALESCE(NULLIF(TRIM(destino.iata), ''), NULLIF(TRIM(destino.icao), ''), NULLIF(TRIM(destino.nomeAeroporto), ''), NULLIF(TRIM(destino.municipio), ''), CONCAT('Aeroporto ', destino.idAeroporto))
            ) AS rota,
            CONCAT(
                COALESCE(NULLIF(TRIM(origem.nomeAeroporto), ''), NULLIF(TRIM(origem.municipio), ''), CONCAT('Aeroporto ', origem.idAeroporto)),
                ' - ',
                COALESCE(NULLIF(TRIM(destino.nomeAeroporto), ''), NULLIF(TRIM(destino.municipio), ''), CONCAT('Aeroporto ', destino.idAeroporto))
            ) AS nomeCompletoRota,
            COUNT(DISTINCT v.idVoo) AS quantidadeVoos,
            SUM(v.qtdPassageiros) AS totalPassageiros,
            SUM(av.numAssentos) AS totalAssentos
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao partida
            ON partida.fkVoo = v.idVoo AND partida.direcao = 'Partida'
        STRAIGHT_JOIN aeroportoDirecao chegada
            ON chegada.fkVoo = v.idVoo AND chegada.direcao = 'Destino'
        STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
        STRAIGHT_JOIN aeroporto origem ON origem.idAeroporto = partida.fkAeroporto
        STRAIGHT_JOIN aeroporto destino ON destino.idAeroporto = chegada.fkAeroporto
        WHERE v.fkCompanhia = ?
          AND v.qtdPassageiros IS NOT NULL
          AND av.numAssentos > 0
          ${filtro.clausula}
        GROUP BY partida.fkAeroporto, chegada.fkAeroporto,
                 origem.iata, destino.iata,
                 origem.icao, destino.icao,
                 origem.nomeAeroporto, destino.nomeAeroporto,
                 origem.municipio, destino.municipio;
    `;

    return database.executar(sql, [id].concat(filtro.params), { logResultados: false });
}

function obterPontosCapacidadeOcupacao(idCompanhia, janelaOuAno) {
    let id = Number(idCompanhia);
    if (!Number.isInteger(id) || id <= 0) {
        return Promise.reject(new Error("Companhia inválida."));
    }

    let periodo = normalizarPeriodo(janelaOuAno);
    let filtro = montarFiltroData("partida.dia", periodo);

    let sql = `
        SELECT
            av.numAssentos AS capacidade,
            v.qtdPassageiros AS passageiros,
            COUNT(*) AS voosMercado,
            SUM(v.fkCompanhia = ?) AS voosCompanhia
        FROM aeroportoDirecao partida
        STRAIGHT_JOIN voo v ON v.idVoo = partida.fkVoo
        STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
        WHERE partida.direcao = 'Partida'
          ${filtro.clausula}
          AND v.qtdPassageiros IS NOT NULL
          AND av.numAssentos > 0
        GROUP BY av.numAssentos, v.qtdPassageiros;
    `;

    return database.executar(sql, [id].concat(filtro.params), { logResultados: false });
}

function obterMediasMensaisProcura(idCompanhia, janelaOuAno) {
    let id = Number(idCompanhia);
    if (!Number.isInteger(id) || id <= 0) {
        return Promise.reject(new Error("Companhia inválida."));
    }

    let periodo = normalizarPeriodo(janelaOuAno);
    let filtro = montarFiltroData("partida.dia", periodo);

    let sql = `
        SELECT
            MONTH(partida.dia) AS mes,
            AVG(v.qtdPassageiros) AS mediaPassageiros,
            AVG(av.numAssentos) AS mediaAssentos,
            COUNT(*) AS quantidadeVoos
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao partida
            ON partida.fkVoo = v.idVoo AND partida.direcao = 'Partida'
        STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
        WHERE v.fkCompanhia = ?
          ${filtro.clausula}
          AND partida.dia IS NOT NULL
          AND v.qtdPassageiros IS NOT NULL
          AND av.numAssentos > 0
        GROUP BY MONTH(partida.dia)
        ORDER BY mes;
    `;

    return database.executar(sql, [id].concat(filtro.params), { logResultados: false });
}

function obterDemandaMensalPorTipo(idCompanhia, janelaOuAno) {
    let id = Number(idCompanhia);
    if (!Number.isInteger(id) || id <= 0) {
        return Promise.reject(new Error("Companhia inválida."));
    }

    let periodo = normalizarPeriodo(janelaOuAno);
    let filtro = montarFiltroData("partida.dia", periodo);

    let sql = `
        SELECT
            MONTH(partida.dia) AS mes,
            SUM(CASE WHEN v.tipoVoo = 0 THEN v.qtdPassageiros ELSE 0 END) AS passageirosComerciais,
            SUM(CASE WHEN v.tipoVoo <> 0 THEN v.qtdPassageiros ELSE 0 END) AS passageirosTuristicos
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao partida
            ON partida.fkVoo = v.idVoo AND partida.direcao = 'Partida'
        WHERE v.fkCompanhia = ?
          ${filtro.clausula}
          AND partida.dia IS NOT NULL
          AND v.qtdPassageiros IS NOT NULL
        GROUP BY MONTH(partida.dia)
        ORDER BY mes;
    `;

    return database.executar(sql, [id].concat(filtro.params), { logResultados: false });
}

function obterDemandaHorarioPorTipo(idCompanhia, janelaOuAno) {
    let id = Number(idCompanhia);
    if (!Number.isInteger(id) || id <= 0) {
        return Promise.reject(new Error("Companhia inválida."));
    }

    let periodo = normalizarPeriodo(janelaOuAno);
    let filtro = montarFiltroData("partida.dia", periodo);

    let sql = `
        SELECT
            FLOOR(HOUR(partida.hora) / 4) AS faixaHorario,
            SUM(CASE WHEN v.tipoVoo = 0 THEN v.qtdPassageiros ELSE 0 END) AS passageirosComerciais,
            SUM(CASE WHEN v.tipoVoo <> 0 THEN v.qtdPassageiros ELSE 0 END) AS passageirosTuristicos
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao partida
            ON partida.fkVoo = v.idVoo AND partida.direcao = 'Partida'
        WHERE v.fkCompanhia = ?
          ${filtro.clausula}
          AND partida.hora IS NOT NULL
          AND v.qtdPassageiros IS NOT NULL
        GROUP BY FLOOR(HOUR(partida.hora) / 4)
        ORDER BY faixaHorario;
    `;

    return database.executar(sql, [id].concat(filtro.params), { logResultados: false });
}

function obterDemandaPorRota(idCompanhia, janelaOuAno) {
    let id = Number(idCompanhia);
    if (!Number.isInteger(id) || id <= 0) {
        return Promise.reject(new Error("Companhia inválida."));
    }

    let periodo = normalizarPeriodo(janelaOuAno);
    let filtro = montarFiltroData("partida.dia", periodo);

    let sql = `
        SELECT
            CONCAT(
                COALESCE(NULLIF(TRIM(origem.iata), ''), NULLIF(TRIM(origem.icao), ''), NULLIF(TRIM(origem.nomeAeroporto), ''), NULLIF(TRIM(origem.municipio), ''), CONCAT('Aeroporto ', origem.idAeroporto)),
                ' - ',
                COALESCE(NULLIF(TRIM(destino.iata), ''), NULLIF(TRIM(destino.icao), ''), NULLIF(TRIM(destino.nomeAeroporto), ''), NULLIF(TRIM(destino.municipio), ''), CONCAT('Aeroporto ', destino.idAeroporto))
            ) AS rota,
            CONCAT(
                COALESCE(NULLIF(TRIM(origem.nomeAeroporto), ''), NULLIF(TRIM(origem.municipio), ''), CONCAT('Aeroporto ', origem.idAeroporto)),
                ' - ',
                COALESCE(NULLIF(TRIM(destino.nomeAeroporto), ''), NULLIF(TRIM(destino.municipio), ''), CONCAT('Aeroporto ', destino.idAeroporto))
            ) AS nomeCompletoRota,
            top.quantidadeVoos,
            top.totalPassageiros
        FROM (
            SELECT
                partida.fkAeroporto AS idOrigem,
                chegada.fkAeroporto AS idDestino,
                COUNT(DISTINCT v.idVoo) AS quantidadeVoos,
                SUM(COALESCE(v.qtdPassageiros, 0)) AS totalPassageiros
            FROM voo v
            STRAIGHT_JOIN aeroportoDirecao partida
                ON partida.fkVoo = v.idVoo AND partida.direcao = 'Partida'
            STRAIGHT_JOIN aeroportoDirecao chegada
                ON chegada.fkVoo = v.idVoo AND chegada.direcao = 'Destino'
            WHERE v.fkCompanhia = ?
              ${filtro.clausula}
            GROUP BY partida.fkAeroporto, chegada.fkAeroporto
            ORDER BY quantidadeVoos DESC, totalPassageiros DESC
            LIMIT 9
        ) top
        JOIN aeroporto origem ON origem.idAeroporto = top.idOrigem
        JOIN aeroporto destino ON destino.idAeroporto = top.idDestino
        ORDER BY top.quantidadeVoos DESC, top.totalPassageiros DESC;
    `;

    return database.executar(sql, [id].concat(filtro.params), { logResultados: false });
}

module.exports = {
    obterInformativoRotas,
    obterPontosCapacidadeOcupacao,
    obterMediasMensaisProcura,
    obterDemandaMensalPorTipo,
    obterDemandaHorarioPorTipo,
    obterDemandaPorRota
};
