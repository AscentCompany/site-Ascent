let database = require("../../database/config");
let http = require("http");
let fs = require("fs");
let { resolverJanela, montarFiltroData } = require("../utils/janelaAnalise");


function notificarAlertas(rotas, faixaOcupacao) {
    // Dentro do Docker o notificador atende pelo nome do container/serviço;
    // fora do Docker (desenvolvimento) usamos localhost.
    let NOTIFICADOR_URL = process.env.NOTIFICADOR_URL
        || (fs.existsSync("/.dockerenv") ? "http://ascent-logs:8080" : "http://localhost:8080");

    rotas.forEach(function (rt) {
        let icone = rt.severidade === "critico" ? "🔴" : "🟡";
        let nivel = rt.severidade === "critico" ? "CRÍTICO" : "ATENÇÃO";
        let mensagem = `${icone} [${nivel}] Alerta Ascent: Rota ${rt.origemIata} → ${rt.destinoIata} com ${rt.ocupacaoMedia}% de ocupação (abaixo de ${faixaOcupacao}%)`;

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
        SELECT idRegraAlerta, faixaOcupacao, severidade,
               janelaAnalise, janelaInicio, janelaFim, ativo, dataCriacao
        FROM regraAlerta
        WHERE fkCompanhia = ${idCompanhia}
        ORDER BY dataCriacao DESC;
    `);
}


function checarDuplicata(faixaOcupacao, janelaAnalise, janelaInicio, janelaFim, idCompanhia, excluirId) {
    let filtroId = excluirId ? `AND idRegraAlerta != ${excluirId}` : "";
    let filtroInicio = janelaInicio ? `janelaInicio = '${janelaInicio}'` : 'janelaInicio IS NULL';
    let filtroFim = janelaFim ? `janelaFim = '${janelaFim}'` : 'janelaFim IS NULL';

    return database.executar(`
        SELECT idRegraAlerta FROM regraAlerta
        WHERE faixaOcupacao = ${faixaOcupacao}
          AND janelaAnalise = '${janelaAnalise}'
          AND fkCompanhia = ${idCompanhia}
          AND ${filtroInicio} AND ${filtroFim}
          ${filtroId}
        LIMIT 1;
    `);
}

function criarRegra(faixaOcupacao, severidade, janelaAnalise, janelaInicio, janelaFim, ativo, idCompanhia, idUsuario) {
    return checarDuplicata(faixaOcupacao, janelaAnalise, janelaInicio, janelaFim, idCompanhia, null)
        .then(function (dup) {

            if (dup.length > 0) return Promise.reject({ duplicata: true, mensagem: "Já existe uma regra com essa configuração." });

            let ini = janelaInicio ? `'${janelaInicio}'` : 'NULL';
            let fim = janelaFim ? `'${janelaFim}'` : 'NULL';

            return database.executar(`
                INSERT INTO regraAlerta (faixaOcupacao, severidade, janelaAnalise, janelaInicio, janelaFim, ativo, fkCompanhia, fkUsuarioCriador)
                VALUES (${faixaOcupacao}, '${severidade}', '${janelaAnalise}', ${ini}, ${fim}, ${ativo ? 1 : 0}, ${idCompanhia}, ${idUsuario});
            `);
        });
}


function editarRegra(idRegra, faixaOcupacao, severidade, janelaAnalise, janelaInicio, janelaFim, ativo, idCompanhia) {
    return checarDuplicata(faixaOcupacao, janelaAnalise, janelaInicio, janelaFim, idCompanhia, idRegra)
        .then(function (dup) {
            if (dup.length > 0) return Promise.reject({ duplicata: true, mensagem: "Já existe uma regra com essa configuração." });

            let ini = janelaInicio ? `'${janelaInicio}'` : 'NULL';
            let fim = janelaFim ? `'${janelaFim}'` : 'NULL';

            return database.executar(`
                UPDATE regraAlerta SET
                    faixaOcupacao = ${faixaOcupacao}, severidade = '${severidade}',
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
            }), r.faixaOcupacao);
        });
}

function excluirRegra(idRegra, idCompanhia) {
    return database.executar(`DELETE FROM alerta WHERE fkRegraAlerta = ${idRegra};`)
        .then(function () {
            return database.executar(`DELETE FROM regraAlerta WHERE idRegraAlerta = ${idRegra} AND fkCompanhia = ${idCompanhia};`);
        });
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

            // Aeroportos internacionais não têm UF brasileira; faz fallback para ICAO (e país) para evitar origem/destino vazios.
            let exprOrigem = "COALESCE(NULLIF(TRIM(ao.uf), ''), NULLIF(TRIM(ao.icao), ''), LEFT(NULLIF(TRIM(ao.pais), ''), 10))";
            let exprDestino = "COALESCE(NULLIF(TRIM(ad2.uf), ''), NULLIF(TRIM(ad2.icao), ''), LEFT(NULLIF(TRIM(ad2.pais), ''), 10))";

            return database.executar(`
                SELECT ${exprOrigem} AS origemIata,
                       ${exprDestino} AS destinoIata,
                       ROUND(100.0 * SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0), 2) AS ocupacaoMedia
                FROM voo v
                JOIN aeroportoDirecao ad  ON ad.fkVoo = v.idVoo AND ad.direcao IN ('Partida', 'ORIGEM')
                JOIN aeroportoDirecao ad3 ON ad3.fkVoo = v.idVoo AND ad3.direcao IN ('Destino', 'DESTINO')
                JOIN aeroporto ao  ON ao.idAeroporto = ad.fkAeroporto
                JOIN aeroporto ad2 ON ad2.idAeroporto = ad3.fkAeroporto
                JOIN aviao av ON av.idAviao = v.fkAviao
                WHERE v.fkCompanhia = ? ${clausulaData}
                  AND v.qtdPassageiros IS NOT NULL AND av.numAssentos > 0
                  AND ${exprOrigem} IS NOT NULL
                  AND ${exprDestino} IS NOT NULL
                GROUP BY ${exprOrigem}, ${exprDestino}
                HAVING ocupacaoMedia < ?
                ORDER BY ocupacaoMedia ASC;
            `, [idCompanhia, ...paramsData, r.faixaOcupacao]).then(function (rotas) {

                return database.executar(`DELETE FROM alerta WHERE fkRegraAlerta = ${idRegra};`)
                    .then(function () {
                        if (!rotas.length) return;

                        // se a regra é de atenção, remove rotas que já estão como crítico no banco
                        let rotasFiltradas = rotas;
                        if (r.severidade === "atencao") {
                            return database.executar(`
                                SELECT origemIata, destinoIata FROM alerta
                                WHERE fkCompanhia = ${idCompanhia} AND severidade = 'critico';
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


function listarAlertas(idCompanhia, apenasNaoLidas) {
    let filtro = apenasNaoLidas ? "AND a.lida = 0" : "";

    return database.executar(`
        SELECT a.idAlerta, a.origemIata, a.destinoIata,
               CONCAT(a.origemIata, ' → ', a.destinoIata) AS rota,
               a.ocupacaoMedia, a.severidade, a.lida, a.dataCriacao,
               r.faixaOcupacao, r.janelaAnalise, r.janelaInicio, r.janelaFim
        FROM alerta a
        JOIN regraAlerta r ON r.idRegraAlerta = a.fkRegraAlerta
        WHERE a.fkCompanhia = ${idCompanhia} ${filtro}
        ORDER BY a.ocupacaoMedia ASC;
    `);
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
    return database.executar(`
        SELECT a.idAlerta, a.origemIata, a.destinoIata,
               CONCAT(a.origemIata, ' → ', a.destinoIata) AS rota,
               a.ocupacaoMedia, a.severidade, a.lida,
               r.faixaOcupacao, r.janelaAnalise, r.janelaInicio, r.janelaFim
        FROM alerta a
        JOIN regraAlerta r ON r.idRegraAlerta = a.fkRegraAlerta
        WHERE a.idAlerta = ${idAlerta} AND a.fkCompanhia = ${idCompanhia} LIMIT 1;
    `).then(function (rows) {

        if (!rows.length) return Promise.reject("Alerta não encontrado.");

        let al = rows[0];
        let exprOrigem = "COALESCE(NULLIF(TRIM(ao.uf), ''), NULLIF(TRIM(ao.icao), ''), LEFT(NULLIF(TRIM(ao.pais), ''), 10))";
        let exprDestino = "COALESCE(NULLIF(TRIM(ad2.uf), ''), NULLIF(TRIM(ad2.icao), ''), LEFT(NULLIF(TRIM(ad2.pais), ''), 10))";

        return database.executar(`
            SELECT YEAR(ad.dia) AS ano,
                   ROUND(100.0 * SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0), 2) AS ocupacaoMedia
            FROM voo v
            JOIN aeroportoDirecao ad  ON ad.fkVoo = v.idVoo AND ad.direcao IN ('Partida', 'ORIGEM')
            JOIN aeroportoDirecao ad3 ON ad3.fkVoo = v.idVoo AND ad3.direcao IN ('Destino', 'DESTINO')
            JOIN aeroporto ao  ON ao.idAeroporto = ad.fkAeroporto
            JOIN aeroporto ad2 ON ad2.idAeroporto = ad3.fkAeroporto
            JOIN aviao av ON av.idAviao = v.fkAviao
            WHERE v.fkCompanhia = ?
              AND ${exprOrigem} = ? AND ${exprDestino} = ?
              AND v.qtdPassageiros IS NOT NULL AND av.numAssentos > 0
            GROUP BY YEAR(ad.dia) ORDER BY ano DESC LIMIT 10;
        `, [idCompanhia, al.origemIata, al.destinoIata]).then(function (historico) {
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
