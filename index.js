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

// Sector que buscas: 'CAMPO'
const TARGET_SECTOR = (process.env.TARGET_SECTOR || 'CAMPO').toUpperCase();

// Intervalos aleatorios para comportamiento 100% humano (35 a 55 segundos)
const MIN_INTERVAL_SEC = 35;
const MAX_INTERVAL_SEC = 55;

// Pausa de 15 minutos al detectar entradas para que compres con total tranquilidad
const PURCHASE_PAUSE_MS = 15 * 60 * 1000;

let checkCount = 0;
let lastCheckTime = 'Aún no iniciado';
let lastStatus = 'Iniciando...';
let currentlyAvailableSectors = [];
let nextCheckInSeconds = 0;
let isPausedForPurchase = false;

// ==========================================
// SERVIDOR WEB (Para que la nube lo mantenga vivo)
// ==========================================
const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
        name: 'Bot Airbag River 24/7 (Modo Incógnito & Seguro)',
        status: isPausedForPurchase ? 'PAUSADO 15 MIN POR COMPRA EN CURSO' : 'ACTIVO Y VIGILANDO',
        seguridad: 'MODO INCOGNITO TOTAL (Sin cookies, IP aislada en la nube, tiempos humanos)',
        sectorBuscado: TARGET_SECTOR,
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
    console.log(`[Seguridad] Modo Incognito activo (sin cookies ni sesion guardada)`);
    console.log(`[Seguridad] Tiempos humanos variables (${MIN_INTERVAL_SEC}s - ${MAX_INTERVAL_SEC}s)`);
    console.log(`[Seguridad] Pausa post-alerta de 15 minutos activada`);
    console.log(`[Bot] Buscando específicamente entradas para: "${TARGET_SECTOR}"`);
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
// CONSULTAR ALLACCESS (MODO INCÓGNITO TOTAL)
// ==========================================
async function checkAllAccess() {
    checkCount++;
    const now = new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
    lastCheckTime = now;

    try {
        // Cabeceras de incógnito total: sin cookies, sin caché, simulando navegador limpio
        const response = await fetch(EVENT_URL, {
            method: 'GET',
            credentials: 'omit', // No enviar ni guardar cookies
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
            console.log(`[${now}] [#${checkCount}] Estado: TODO AGOTADO - Vigilando...`);
            scheduleNextCheck();
            return;
        }

        // Buscar si está el sector deseado (ej: CAMPO)
        const matchingSectors = availableSectors.filter(s => {
            if (!TARGET_SECTOR) return true;
            return s.name.toUpperCase().includes(TARGET_SECTOR);
        });

        if (matchingSectors.length === 0) {
            // Hay entradas de otros sectores (ej: Platea $120.000)
            const otros = availableSectors.map(s => `${s.name} ($${s.price})`).join(', ');
            lastStatus = `Hay entradas pero no de ${TARGET_SECTOR}: ${otros}`;
            console.log(`[${now}] [#${checkCount}] Aviso: Hay entradas de otros sectores (${otros}) - Esperando ${TARGET_SECTOR}...`);
            scheduleNextCheck();
            return;
        }

        // ¡¡¡CAMPO GENERAL DETECTADO!!!
        lastStatus = `¡¡¡${TARGET_SECTOR} DISPONIBLE!!!`;
        console.log(`\n🚨🚨🚨 [${now}] ¡¡¡ENTRADAS DE ${TARGET_SECTOR} DISPONIBLES EN ALLACCESS!!! 🚨🚨🚨`);

        let sectorsDetails = matchingSectors.map(s => `• <b>${s.name}</b>: $${s.price} (Cupos detectados: ${s.cupos || 'Disponibles'})`).join('\n');

        const alertMsg = `🚨 <b>¡¡¡HAY ENTRADAS PARA ${TARGET_SECTOR} EN RIVER!!!</b>\n\n`
            + `¡Se acaban de habilitar las entradas que buscabas!\n\n`
            + `<b>Sectores disponibles:</b>\n${sectorsDetails}\n\n`
            + `👉 <a href="${EVENT_URL}">HACER CLIC AQUÍ PARA COMPRAR URGENTE</a>\n\n`
            + `<i>(El bot se pausó automáticamente por 15 minutos para no interferir con tu compra).</i>`;

        await sendTelegram(alertMsg);

        // PAUSA DE SEGURIDAD DE 15 MINUTOS PARA TU COMPRA
        isPausedForPurchase = true;
        console.log(`[Seguridad] Bot en pausa por 15 minutos mientras compras. Reanudando a las: ` +
            new Date(Date.now() + PURCHASE_PAUSE_MS).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }));

        setTimeout(() => {
            isPausedForPurchase = false;
            console.log('[Seguridad] Fin de la pausa de 15 minutos. Reanudando monitoreo normal...');
            scheduleNextCheck();
        }, PURCHASE_PAUSE_MS);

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
    // Generar intervalo aleatorio entre MIN_INTERVAL_SEC y MAX_INTERVAL_SEC (ej: entre 35s y 55s)
    nextCheckInSeconds = Math.floor(Math.random() * (MAX_INTERVAL_SEC - MIN_INTERVAL_SEC + 1)) + MIN_INTERVAL_SEC;
    setTimeout(checkAllAccess, nextCheckInSeconds * 1000);
}

// Iniciar primer chequeo inmediato
checkAllAccess();
