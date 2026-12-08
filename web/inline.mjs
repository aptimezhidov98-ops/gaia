// Вшивает собранный код глобуса прямо в страницу: получается один файл index.html,
// который открывается откуда угодно (в том числе из файлового менеджера на телефоне).
import { readFileSync, writeFileSync } from "node:fs";

const html = readFileSync("web/index.html", "utf8");
const js = readFileSync("dist/gaia.js", "utf8").replaceAll("</script", "<\\/script");
const marker = '<script src="gaia.js"></script>';
if (!html.includes(marker)) throw new Error("В web/index.html нет строки подключения gaia.js");
writeFileSync("dist/index.html", html.replace(marker, () => `<script>${js}</script>`));
