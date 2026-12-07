let database = require("../../database/config");
let http = require("http");
let fs = require("fs");
let { resolverJanela, montarFiltroData, CONDICAO_VOO_PASSAGEIROS } = require("../utils/janelaAnalise");


function notificarAlertas(rotas, faixaOcupacao, escopo) {
    // Dentro do Docker o notificador atende pelo nome do container/serviço;
    // fora do Docker (desenvolvimento) usamos localhost.
    let NOTIFICADOR_URL = process.env.NOTIFICADOR_URL
        || (fs.existsSync("/.dockerenv") ? "http://ascent-logs:8080" : "http://localhost:8080");
    let tagEscopo = escopo === "base" ? " (Toda a base)" : "";

    rotas.forEach(function (rt) {
        let icone = rt.severidade === "critico" ? "🔴" : "🟡";
        let nivel = rt.severidade === "critico" ? "CRÍTICO" : "ATENÇÃO";
        let mensagem = `${icone} [${nivel}] Alerta Ascent${tagEscopo}: Rota ${rt.origemIata} → ${rt.destinoIata} com ${rt.ocupacaoMedia}% de ocupação (abaixo de ${faixaOcupacao}%)`;

        let payload = JSON.stringify({
            mensagem: mensagem,
            enviarSlack: true
        });

        let urlParsed = new URL(NOTIFICADOR_URL + "/api/notificar");

        let options = {
            hostname: urlParsed.hostname,
            port: urlParsed.port || 8080,
            path: "/api/notificar",
            method: "POST",
            headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
        };

        let req = http.request(options, function (res) {
            res.resume();
            console.log(`Notificação enviada para rota ${rt.origemIata} → ${rt.destinoIata}: status ${res.statusCode}`);
        });

        req.on("error", function (e) {
            console.log("NotificadorApp indisponível, alerta registrado apenas no banco.");
        });

        req.write(payload);
        req.end();
    });
}


function listarRegras(idCompanhia) {
    return database.executar(`
        SELECT idRegraAlerta, faixaOcupacao, severidade, escopo,
               janelaAnalise, janelaInicio, janelaFim, ativo, dataCriacao
        FROM regraAlerta
        WHERE fkCompanhia = ${idCompanhia}
        ORDER BY dataCriacao DESC;
    `);
}


function checarDuplicata(faixaOcupacao, escopo, janelaAnalise, janelaInicio, janelaFim, idCompanhia, excluirId) {
    let filtroId = excluirId ? `AND idRegraAlerta != ${excluirId}` : "";
    let filtroInicio = janelaInicio ? `janelaInicio = '${janelaInicio}'` : 'janelaInicio IS NULL';
    let filtroFim = janelaFim ? `janelaFim = '${janelaFim}'` : 'janelaFim IS NULL';

    return database.executar(`
        SELECT idRegraAlerta FROM regraAlerta
        WHERE faixaOcupacao = ${faixaOcupacao}
          AND escopo = '${escopo}'
          AND janelaAnalise = '${janelaAnalise}'
          AND fkCompanhia = ${idCompanhia}
          AND ${filtroInicio} AND ${filtroFim}
          ${filtroId}
        LIMIT 1;
    `);
}

function criarRegra(faixaOcupacao, severidade, escopo, janelaAnalise, janelaInicio, janelaFim, ativo, idCompanhia, idUsuario) {
    return checarDuplicata(faixaOcupacao, escopo, janelaAnalise, janelaInicio, janelaFim, idCompanhia, null)
        .then(function (dup) {

            if (dup.length > 0) return Promise.reject({ duplicata: true, mensagem: "Já existe uma regra com essa configuração." });

            let ini = janelaInicio ? `'${janelaInicio}'` : 'NULL';
            let fim = janelaFim ? `'${janelaFim}'` : 'NULL';

            return database.executar(`
                INSERT INTO regraAlerta (faixaOcupacao, severidade, escopo, janelaAnalise, janelaInicio, janelaFim, ativo, fkCompanhia, fkUsuarioCriador)
                VALUES (${faixaOcupacao}, '${severidade}', '${escopo}', '${janelaAnalise}', ${ini}, ${fim}, ${ativo ? 1 : 0}, ${idCompanhia}, ${idUsuario});
            `);
        });
}


function editarRegra(idRegra, faixaOcupacao, severidade, escopo, janelaAnalise, janelaInicio, janelaFim, ativo, idCompanhia) {
    return checarDuplicata(faixaOcupacao, escopo, janelaAnalise, janelaInicio, janelaFim, idCompanhia, idRegra)
        .then(function (dup) {
            if (dup.length > 0) return Promise.reject({ duplicata: true, mensagem: "Já existe uma regra com essa configuração." });

            let ini = janelaInicio ? `'${janelaInicio}'` : 'NULL';
            let fim = janelaFim ? `'${janelaFim}'` : 'NULL';

            return database.executar(`
                UPDATE regraAlerta SET
                    faixaOcupacao = ${faixaOcupacao}, severidade = '${severidade}', escopo = '${escopo}',
                    janelaAnalise = '${janelaAnalise}', janelaInicio = ${ini}, janelaFim = ${fim},
                    ativo = ${ativo ? 1 : 0}
                WHERE idRegraAlerta = ${idRegra} AND fkCompanhia = ${idCompanhia};
            `);
        });
}

function inserirAlertas(rotas, r, idRegra, idCompanhia) {
    if (!rotas.length) return Promise.resolve();

    let placeholders = [];
    let params = [];
    rotas.forEach(function (rt) {
        placeholders.push("(?, ?, ?, ?, 0, ?, ?)");
        params.push(rt.origemIata, rt.destinoIata, rt.ocupacaoMedia, r.severidade, idRegra, idCompanhia);
    });

    return database.executar(
        `INSERT INTO alerta (origemIata, destinoIata, ocupacaoMedia, severidade, lida, fkRegraAlerta, fkCompanhia) VALUES ${placeholders.join(", ")};`,
        params
    )
        .then(function () {
            notificarAlertas(rotas.map(function (rt) {
                return { origemIata: rt.origemIata, destinoIata: rt.destinoIata, ocupacaoMedia: rt.ocupacaoMedia, severidade: r.severidade };
            }), r.faixaOcupacao, r.escopo);
        });
}

function excluirRegra(idRegra, idCompanhia) {
    return database.executar(`DELETE FROM alerta WHERE fkRegraAlerta = ${idRegra};`)
        .then(function () {
            return database.executar(`DELETE FROM regraAlerta WHERE idRegraAlerta = ${idRegra} AND fkCompanhia = ${idCompanhia};`);
        });
}


function expressaoCodigoAeroporto(alias) {
    return `LEFT(COALESCE(NULLIF(TRIM(${alias}.iata), ''), NULLIF(TRIM(${alias}.icao), ''), NULLIF(TRIM(${alias}.nomeAeroporto), ''), NULLIF(TRIM(${alias}.municipio), ''), CONCAT('AERO', ${alias}.idAeroporto)), 10)`;
}

function montarCondicaoAeroportoAlerta(alias, codigo) {
    let upper = String(codigo || "").trim().toUpperCase();
    return {
        clausula: `(UPPER(TRIM(${alias}.iata)) = ? OR UPPER(TRIM(${alias}.icao)) = ? OR UPPER(LEFT(COALESCE(NULLIF(TRIM(${alias}.nomeAeroporto), ''), NULLIF(TRIM(${alias}.municipio), '')), 10)) = ?)`,
        params: [upper, upper, upper]
    };
}


function processarRegra(idRegra, idCompanhia) {
    return database.executar(`SELECT * FROM regraAlerta WHERE idRegraAlerta = ${idRegra} AND fkCompanhia = ${idCompanhia} LIMIT 1;`)
        .then(function (rows) {

            if (!rows.length || !rows[0].ativo) return;

            let r = rows[0];
            let clausulaData = "";
            let paramsData = [];

            if (r.janelaAnalise === "personalizado" && r.janelaInicio && r.janelaFim) {
                clausulaData = "AND ad.dia BETWEEN ? AND ?";
                paramsData = [r.janelaInicio, r.janelaFim];
            } else {
                let janelaInfo = resolverJanela(r.janelaAnalise);
                let filtro = montarFiltroData("ad.dia", janelaInfo);
                clausulaData = filtro.clausula;
                paramsData = filtro.params;
            }

            let exprOrigem = expressaoCodigoAeroporto("ao");
            let exprDestino = expressaoCodigoAeroporto("ad2");
            let escopoRegra = r.escopo === "base" ? "base" : "companhia";
            let sqlRotas = "";
            let paramsRotas = [];

            if (escopoRegra === "base") {
                sqlRotas = `
                    SELECT ${exprOrigem} AS origemIata,
                           ${exprDestino} AS destinoIata,
                           agrupado.ocupacaoMedia
                    FROM (
                        SELECT ad.fkAeroporto AS idOrigem,
                               ad3.fkAeroporto AS idDestino,
                               ROUND(100.0 * SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0), 2) AS ocupacaoMedia
                        FROM aeroportoDirecao ad
                        STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
                        STRAIGHT_JOIN aeroportoDirecao ad3 ON ad3.fkVoo = v.idVoo AND ad3.direcao = 'Destino'
                        STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
                        WHERE ad.direcao = 'Partida' ${clausulaData}
                          AND ${CONDICAO_VOO_PASSAGEIROS} AND av.numAssentos > 0
                        GROUP BY ad.fkAeroporto, ad3.fkAeroporto
                        HAVING ocupacaoMedia < ?
                    ) agrupado
                    JOIN aeroporto ao  ON ao.idAeroporto = agrupado.idOrigem
                    JOIN aeroporto ad2 ON ad2.idAeroporto = agrupado.idDestino
                    ORDER BY agrupado.ocupacaoMedia ASC;
                `;
                paramsRotas = [...paramsData, Number(r.faixaOcupacao)];
            } else {
                sqlRotas = `
                    SELECT ${exprOrigem} AS origemIata,
                           ${exprDestino} AS destinoIata,
                           agrupado.ocupacaoMedia
                    FROM (
                        SELECT ad.fkAeroporto AS idOrigem,
                               ad3.fkAeroporto AS idDestino,
                               ROUND(100.0 * SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0), 2) AS ocupacaoMedia
                        FROM voo v
                        STRAIGHT_JOIN aeroportoDirecao ad  ON ad.fkVoo = v.idVoo AND ad.direcao = 'Partida'
                        STRAIGHT_JOIN aeroportoDirecao ad3 ON ad3.fkVoo = v.idVoo AND ad3.direcao = 'Destino'
                        STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
                        WHERE v.fkCompanhia = ? ${clausulaData}
                          AND ${CONDICAO_VOO_PASSAGEIROS} AND av.numAssentos > 0
                        GROUP BY ad.fkAeroporto, ad3.fkAeroporto
                        HAVING ocupacaoMedia < ?
                    ) agrupado
                    JOIN aeroporto ao  ON ao.idAeroporto = agrupado.idOrigem
                    JOIN aeroporto ad2 ON ad2.idAeroporto = agrupado.idDestino
                    ORDER BY agrupado.ocupacaoMedia ASC;
                `;
                paramsRotas = [idCompanhia, ...paramsData, Number(r.faixaOcupacao)];
            }

            return database.executar(sqlRotas, paramsRotas, { logResultados: false }).then(function (rotas) {

                return database.executar(`DELETE FROM alerta WHERE fkRegraAlerta = ${idRegra};`)
                    .then(function () {
                        if (!rotas.length) return;

                        // se a regra é de atenção, remove rotas que já estão como crítico no banco (no mesmo escopo)
                        let rotasFiltradas = rotas;
                        if (r.severidade === "atencao") {
                            return database.executar(`
                                SELECT a.origemIata, a.destinoIata
                                FROM alerta a
                                JOIN regraAlerta ra ON ra.idRegraAlerta = a.fkRegraAlerta
                                WHERE a.fkCompanhia = ${idCompanhia}
                                  AND a.severidade = 'critico'
                                  AND ra.escopo = '${escopoRegra}';
                            `).then(function (criticas) {
                                let chavesCriticas = criticas.map(c => c.origemIata + "→" + c.destinoIata);
                                rotasFiltradas = rotas.filter(rt => !chavesCriticas.includes(rt.origemIata + "→" + rt.destinoIata));
                                return inserirAlertas(rotasFiltradas, r, idRegra, idCompanhia);
                            });
                        }

                        return inserirAlertas(rotasFiltradas, r, idRegra, idCompanhia);
                    });
            });
        });
}


function buscarMapaNomesAeroportos() {
    return database.executar(`
        SELECT NULLIF(TRIM(iata), '') AS iata,
               NULLIF(TRIM(icao), '') AS icao,
               COALESCE(NULLIF(TRIM(nomeAeroporto), ''), NULLIF(TRIM(municipio), '')) AS nomeAeroporto
        FROM aeroporto;
    `, [], { logResultados: false }).then(function (aeroportos) {
        let mapa = Object.create(null);

        // Prioridade: IATA > ICAO > prefixo de 10 chars do nome
        aeroportos.forEach(function (a) {
            let nome = a.nomeAeroporto;
            if (!nome) return;
            if (a.iata) {
                let chaveIata = a.iata.toUpperCase();
                if (!mapa[chaveIata]) mapa[chaveIata] = nome;
            }
        });
        aeroportos.forEach(function (a) {
            let nome = a.nomeAeroporto;
            if (!nome) return;
            if (a.icao) {
                let chaveIcao = a.icao.toUpperCase();
                if (!mapa[chaveIcao]) mapa[chaveIcao] = nome;
            }
            let chaveNome = nome.slice(0, 10).toUpperCase();
            if (chaveNome && !mapa[chaveNome]) mapa[chaveNome] = nome;
        });

        return mapa;
    });
}

function enriquecerAlertaComNomes(alerta, mapaNomes) {
    let chaveOrigem = String(alerta.origemIata || "").trim().toUpperCase();
    let chaveDestino = String(alerta.destinoIata || "").trim().toUpperCase();
    let nomeOrigem = mapaNomes[chaveOrigem] || null;
    let nomeDestino = mapaNomes[chaveDestino] || null;

    alerta.nomeOrigem = nomeOrigem;
    alerta.nomeDestino = nomeDestino;
    alerta.nomeCompletoRota = (nomeOrigem || alerta.origemIata) + " → " + (nomeDestino || alerta.destinoIata);
    return alerta;
}


function listarAlertas(idCompanhia, apenasNaoLidas) {
    let filtro = apenasNaoLidas ? "AND a.lida = 0" : "";

    return Promise.all([
        database.executar(`
            SELECT a.idAlerta, a.origemIata, a.destinoIata,
                   CONCAT(a.origemIata, ' → ', a.destinoIata) AS rota,
                   a.ocupacaoMedia, a.severidade, a.lida, a.dataCriacao,
                   r.faixaOcupacao, r.escopo, r.janelaAnalise, r.janelaInicio, r.janelaFim
            FROM alerta a
            JOIN regraAlerta r ON r.idRegraAlerta = a.fkRegraAlerta
            WHERE a.fkCompanhia = ${idCompanhia} ${filtro}
            ORDER BY a.ocupacaoMedia ASC;
        `),
        buscarMapaNomesAeroportos()
    ]).then(function (resultados) {
        let alertas = resultados[0];
        let mapaNomes = resultados[1];
        return alertas.map(function (al) {
            return enriquecerAlertaComNomes(al, mapaNomes);
        });
    });
}

function contarNaoLidas(idCompanhia) {
    return database.executar(`SELECT COUNT(*) AS total FROM alerta WHERE fkCompanhia = ${idCompanhia} AND lida = 0;`);
}

function marcarLida(idAlerta, idCompanhia) {
    return database.executar(`UPDATE alerta SET lida = 1 WHERE idAlerta = ${idAlerta} AND fkCompanhia = ${idCompanhia};`);
}

function marcarTodasLidas(idCompanhia) {
    return database.executar(`UPDATE alerta SET lida = 1 WHERE fkCompanhia = ${idCompanhia};`);
}


function detalheAlerta(idAlerta, idCompanhia) {
    return Promise.all([
        database.executar(`
            SELECT a.idAlerta, a.origemIata, a.destinoIata,
                   CONCAT(a.origemIata, ' → ', a.destinoIata) AS rota,
                   a.ocupacaoMedia, a.severidade, a.lida,
                   r.faixaOcupacao, r.escopo, r.janelaAnalise, r.janelaInicio, r.janelaFim
            FROM alerta a
            JOIN regraAlerta r ON r.idRegraAlerta = a.fkRegraAlerta
            WHERE a.idAlerta = ${idAlerta} AND a.fkCompanhia = ${idCompanhia} LIMIT 1;
        `),
        buscarMapaNomesAeroportos()
    ]).then(function (resultados) {
        let rows = resultados[0];
        let mapaNomes = resultados[1];

        if (!rows.length) return Promise.reject("Alerta não encontrado.");

        let al = enriquecerAlertaComNomes(rows[0], mapaNomes);
        let condOrigem = montarCondicaoAeroportoAlerta("ao", al.origemIata);
        let condDestino = montarCondicaoAeroportoAlerta("ad2", al.destinoIata);

        let filtroCompanhia = al.escopo === "base" ? "" : "v.fkCompanhia = ? AND ";
        let paramsHistorico = al.escopo === "base"
            ? [...condOrigem.params, ...condDestino.params]
            : [idCompanhia, ...condOrigem.params, ...condDestino.params];

        return database.executar(`
            SELECT YEAR(ad.dia) AS ano,
                   ROUND(100.0 * SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0), 2) AS ocupacaoMedia
            FROM voo v
            JOIN aeroportoDirecao ad  ON ad.fkVoo = v.idVoo AND ad.direcao = 'Partida'
            JOIN aeroportoDirecao ad3 ON ad3.fkVoo = v.idVoo AND ad3.direcao = 'Destino'
            JOIN aeroporto ao  ON ao.idAeroporto = ad.fkAeroporto
            JOIN aeroporto ad2 ON ad2.idAeroporto = ad3.fkAeroporto
            JOIN aviao av ON av.idAviao = v.fkAviao
            WHERE ${filtroCompanhia}
              ${condOrigem.clausula}
              AND ${condDestino.clausula}
              AND ${CONDICAO_VOO_PASSAGEIROS} AND av.numAssentos > 0
            GROUP BY YEAR(ad.dia) ORDER BY ano DESC LIMIT 10;
        `, paramsHistorico, { logResultados: false }).then(function (historico) {
            return { alerta: al, historico: historico };
        });
    });
}

module.exports = {
    listarRegras,
    criarRegra,
    editarRegra,
    excluirRegra,
    processarRegra,
    listarAlertas,
    contarNaoLidas,
    marcarLida,
    marcarTodasLidas,
    detalheAlerta
};
