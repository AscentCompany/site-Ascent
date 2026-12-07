var express = require("express");
var router = express.Router();
var recomendacaoController = require("../controllers/recomendacaoController");

router.get("/:idCompanhia", function (req, res) {
    recomendacaoController.listarRecomendacoes(req, res);
});

module.exports = router;
