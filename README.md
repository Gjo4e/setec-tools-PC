# Setec Tools — Windows Edition

Неофицијална Windows апликација во **Electron + JavaScript**, со нов десктоп интерфејс.

## Што е имплементирано (v0.1.0)

- Десктоп dark UI со странична навигација, без скенер или камера.
- Пребарување по шифра / назив преку конфигурирачки Setec JSON endpoints.
- Картички со производи, слика, цени, спецификации, гаранција и детална залиха по салон од `variants[].inventory[].location_levels[]`.
- **Корпа** наместо „Листа“, со количини, вкупна цена и информативна пресметка на ануитетни месечни рати.
- Споредба на два производи, основен PC Studio и историја зачувана локално.
- Fixture за тестирање со кориснички доставен Network JSON за шифра 63131 (17.12.2026).
- GitHub Actions workflow за изградба на Windows NSIS installer и portable EXE.

## Стартување

Потребни: Node.js 22 и Windows 10/11.

```sh
npm install
npm start
```

За креирање Windows EXE:

```sh
npm run build:win
```

GitHub → Actions → **Build Windows app** → Run workflow; инсталерот е во Artifacts по успешен build. EXE не е дигитално потпишан.

## Поврзување со Setec во живо

**Важно:** приложениот пример од Chrome DevTools е **Response JSON**, но не го содржи целосниот **Request URL (host + path + query)** за пребарување и за детали. Не смееме да измислиме приватен endpoint или да прикажеме примерна залиха како live. Затоа првата верзија има конфигурирачки URLs:

1. Отвори https://www.setec.mk во Chrome.
2. F12 → Network → Fetch/XHR.
3. Пребарај производ или отвори детали за производ.
4. Избери соодветно JSON барање (на пр. `products-with-details-web?handle=...`), во Headers копирај го **целосниот Request URL**.
5. Во **Поставки** на Windows апликацијата внеси го URL и заменете ја вредноста на променливиот query параметар со `{handle}`, `{code}` или `{query}`. Пример за *формат* (НЕ е потврден API endpoint): `https://setec.mk/.../products-with-details-web?handle={handle}`.
6. За пребарување по име внеси го endpoint-от од search Fetch/XHR со `{query}`.

Барањата се ограничени на HTTPS `setec.mk` поддомени; не се чуваат тајни или колачиња. Апликацијата јавува јасна грешка кога не добива валиден JSON и **не измислува количини**.

Адаптерот за JSON поддржува `product`, `data.product`, листи `products` / `results`, цени од `price_lists` и `calculated_price`, и залихи од `location_levels[].available_quantity` со `sales_channels[].name`.

**Залихите и цените се информативни.** Достапноста мора да се потврди кај Setec. Изворот може да има промени, ограничувања или анти-бот заштита.

## Рати

За вкупна сума `P`, број рати `n`, годишна камата `a`: `r=a/1200`, `M=P*r*(1+r)^n / ((1+r)^n-1)`. Ако `a=0`, тогаш `M=P/n`. Не се вклучени такси, провизии и други услови. Ова **не е кредитна понуда** и во апликацијата нема вистинско купување.

## Структура

- `src/main.js` — Electron main process, secure HTTPS request adapter, product normalization.
- `src/preload.js` — isolated IPC bridge.
- `src/index.html`, `src/styles.css`, `src/renderer.js` — desktop UI.
- `fixtures/example-response.json` — тест JSON, не live податоци.
- `.github/workflows/windows.yml` — Windows build.

## Ограничувања во оваа фаза

- Live endpoints не се потврдени (за нив се потребни целосни Network Request URLs).
- PC Studio не прави автоматска валидација на компатибилност.
- Корпата е локален информативен список, не официјална Setec кошничка.
- Инсталерот сè уште треба да се провери на Windows машина.

**Изработено од gjo4e. Независно од Setec.**
