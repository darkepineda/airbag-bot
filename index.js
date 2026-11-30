const http = require('http');

// Evitar bloqueos de certificados SSL
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// ==========================================
// CONFIGURACIÓN DEL BOT
// ==========================================
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '9143813393:AAG3YyUtXMxN4Afr8h3TXY0h-yVs6dtdRBo';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '1959755841';
const EVENT_URL = 'https://www.allaccess.com.ar/event/airbag';
const PORT = process.env.PORT || 3000;

// Sector prioritario que más te importa
const TARGET_SECTOR = 'CAMPO';

// Intervalos aleatorios para comportamiento 100% humano (35 a 55 segundos)
const MIN_INTERVAL_SEC = 35;
const MAX_INTERVAL_SEC = 55;

// Pausa de 15 minutos al detectar tu entrada de CAMPO GENERAL para comprar tranquilo
const PURCHASE_PAUSE_MS = 15 * 60 * 1000;

let checkCount = 0;
let lastCheckTime = 'Aún no iniciado';
let lastStatus = 'Iniciando...';
let currentlyAvailableSectors = [];
let nextCheckInSeconds = 0;
let isPausedForPurchase = false;
let lastNotifiedOtherSectors = ''; // Para no spamear si una platea queda abierta

// ==========================================
// SERVIDOR WEB (Para que la nube lo mantenga vivo)
// ==========================================
const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
        name: 'Bot Airbag River 24/7 (Prioridad CAMPO + Alertas Generales)',
        status: isPausedForPurchase ? 'PAUSADO 15 MIN POR COMPRA DE CAMPO' : 'ACTIVO Y VIGILANDO',
        sectorFavorito: TARGET_SECTOR,
        sectoresConEntradasAhora: currentlyAvailableSectors,
        checksRealizados: checkCount,
        ultimoChequeo: lastCheckTime,
        proximoChequeoEnSegundos: isPausedForPurchase ? 'En pausa de compra' : nextCheckInSeconds,
        ultimoEstadoAllAccess: lastStatus,
        urlEvento: EVENT_URL
    }, null, 2));
});

server.listen(PORT, () => {
    console.log(`[Servidor] Escuchando en el puerto ${PORT}`);
    console.log(`[Bot] Vigilando AllAccess con PRIORIDAD ABSOLUTA en: "${TARGET_SECTOR}"`);
    console.log(`[Bot] Tambien se avisara si aparece cualquier otra entrada disponible`);
});

// ==========================================
// FUNCIÓN PARA ENVIAR TELEGRAM
// ==========================================
async function sendTelegram(message) {
    try {
        const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: TELEGRAM_CHAT_ID,
                text: message,
                parse_mode: 'HTML'
            })
        });
        const data = await res.json();
        if (data.ok) {
            console.log('[Telegram] Alerta enviada con éxito.');
        } else {
            console.error('[Telegram] Error al enviar:', data.description);
        }
    } catch (err) {
        console.error('[Telegram] Excepción:', err.message);
    }
}

// ==========================================
// EXTRAER SECTORES DISPONIBLES DEL HTML
// ==========================================
function parseAvailableSectors(html) {
    const list = [];
    const start = html.indexOf('"sectors":[');
    const chartIdx = html.indexOf('}],"chartURL"', start);

    if (start !== -1 && chartIdx !== -1) {
        try {
            const jsonStr = html.substring(start + 10, chartIdx + 2);
            const sectors = JSON.parse(jsonStr);

            for (const s of sectors) {
                const availRates = (s.rates || []).filter(r => r.available === true || (r.availability && r.availability > 0));
                if (availRates.length > 0) {
                    const price = availRates[0].price;
                    const totalCupos = availRates.reduce((acc, r) => acc + (r.availability || 0), 0);
                    list.push({
                        name: s.name,
                        price: price,
                        cupos: totalCupos
                    });
                }
            }
        } catch (e) {}
    }
    return list;
}

// ==========================================
// CONSULTAR ALLACCESS
// ==========================================
async function checkAllAccess() {
    checkCount++;
    const now = new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
    lastCheckTime = now;

    try {
        const response = await fetch(EVENT_URL, {
            method: 'GET',
            credentials: 'omit',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                'Accept-Language': 'es-AR,es;q=0.9,en-US;q=0.8,en;q=0.7',
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache'
            }
        });

        if (!response.ok) {
            lastStatus = `HTTP Error ${response.status}`;
            console.log(`[${now}] [#${checkCount}] Aviso: Error HTTP ${response.status}`);
            scheduleNextCheck();
            return;
        }

        const html = await response.text();
        const availableSectors = parseAvailableSectors(html);
        currentlyAvailableSectors = availableSectors.map(s => `${s.name} ($${s.price})`);

        if (availableSectors.length === 0) {
            lastStatus = 'AGOTADO TOTAL (Sin sectores disponibles)';
            lastNotifiedOtherSectors = ''; // Reiniciar
            console.log(`[${now}] [#${checkCount}] Estado: TODO AGOTADO - Vigilando...`);
            scheduleNextCheck();
            return;
        }

        // 1. VERIFICAR SI HAY ENTRADAS DE CAMPO GENERAL (PRIORIDAD MÁXIMA)
        const campoSectors = availableSectors.filter(s => s.name.toUpperCase().includes(TARGET_SECTOR));

        if (campoSectors.length > 0) {
            // ¡¡¡CAMPO GENERAL DETECTADO!!!
            lastStatus = `¡¡¡${TARGET_SECTOR} DISPONIBLE!!!`;
            console.log(`\n🚨🚨🚨 [${now}] ¡¡¡ENTRADAS DE CAMPO GENERAL DISPONIBLES EN ALLACCESS!!! 🚨🚨🚨`);

            let campoDetails = campoSectors.map(s => `• <b>${s.name}</b>: $${s.price} (Cupos: ${s.cupos || 'Disponibles'})`).join('\n');

            const alertMsg = `🚨🚨🚨 <b>¡¡¡ATENCIÓN URGENTE: SE LIBERÓ CAMPO GENERAL EN RIVER!!!</b> 🚨🚨🚨\n\n`
                + `¡Habilitaron la entrada que buscabas!\n\n`
                + `<b>Detalles:</b>\n${campoDetails}\n\n`
                + `👉 <a href="${EVENT_URL}">HACER CLIC AQUÍ PARA COMPRAR URGENTE</a>\n\n`
                + `<i>(El bot se pausó automáticamente por 15 minutos para que compres con total tranquilidad y sin actividad de red).</i>`;

            await sendTelegram(alertMsg);

            // Pausa de seguridad de 15 minutos para tu compra de Campo
            isPausedForPurchase = true;
            console.log(`[Seguridad] Bot en pausa por 15 minutos mientras compras Campo General.`);

            setTimeout(() => {
                isPausedForPurchase = false;
                console.log('[Seguridad] Fin de la pausa. Reanudando monitoreo normal...');
                scheduleNextCheck();
            }, PURCHASE_PAUSE_MS);
            return;
        }

        // 2. SI NO ES CAMPO PERO HAY OTROS SECTORES (EJ: PLATEA), TE AVISA DE FORMA INFORMATIVA
        const otrosStr = availableSectors.map(s => `• ${s.name}: $${s.price}`).join('\n');
        const signature = availableSectors.map(s => s.name).sort().join('|');

        lastStatus = `Entradas de otros sectores: ${currentlyAvailableSectors.join(', ')}`;
        console.log(`[${now}] [#${checkCount}] Aviso: Hay entradas de otro sector (${currentlyAvailableSectors.join(', ')}) - Vigilando CAMPO...`);

        // Solo notificar si cambió la lista de plateas para no spamear cada 40 segundos
        if (lastNotifiedOtherSectors !== signature) {
            lastNotifiedOtherSectors = signature;

            const infoMsg = `🎟️ <b>[ALLACCESS] Se liberaron entradas de otro sector</b>\n\n`
                + `<i>(Aviso informativo: No es Campo General, pero hay lugares disponibles)</i>\n\n`
                + `<b>Sectores disponibles:</b>\n${otrosStr}\n\n`
                + `👉 <a href="${EVENT_URL}">Ver en AllAccess</a>\n\n`
                + `<i>El bot sigue buscando activamente tu entrada de <b>CAMPO GENERAL</b>...</i>`;

            await sendTelegram(infoMsg);
        }

        scheduleNextCheck();

    } catch (err) {
        lastStatus = `Error: ${err.message}`;
        console.log(`[${now}] [#${checkCount}] Error temporal: ${err.message}`);
        scheduleNextCheck();
    }
}

// ==========================================
// PLANIFICAR PRÓXIMO CHEQUEO CON TIEMPO ALEATORIO
// ==========================================
function scheduleNextCheck() {
    nextCheckInSeconds = Math.floor(Math.random() * (MAX_INTERVAL_SEC - MIN_INTERVAL_SEC + 1)) + MIN_INTERVAL_SEC;
    setTimeout(checkAllAccess, nextCheckInSeconds * 1000);
}

// Iniciar primer chequeo inmediato
checkAllAccess();
