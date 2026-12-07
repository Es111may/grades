import { Bone, Line } from './Bone';

/**
 * Каркасы «Экономики»: пока сервер ждёт HR (до 8 с) и пока едет chart.js.
 * Геометрия повторяет страницу: заголовок, ряд контролов (h-10: год и отдел
 * слева, суммы и настройки справа), «Итоги» (шесть выводов), bento 188 px,
 * «Год к году», «Куда ушли деньги», «По уровням», «Зарплаты по 9-box» —
 * страница после загрузки не прыгает. Год в «Итогах» — костью: каркас не
 * знает, какой год выбран в адресе.
 */

/** Строки «Год к году» по группам: команда, деньги, повышения, компания. */
const YOY_GROUPS = [5, 5, 4, 1];

/** «Динамика по месяцам», пока грузится chart.js: шапка, считывание, три панели. */
export function MonthlySkeleton() {
  return (
    <section className="card p-5 min-w-0" aria-busy="true">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-medium">Динамика по месяцам</h3>
          <Line className="h-2.5 w-40 mt-1.5" />
        </div>
        <Bone className="h-8 w-[148px] rounded-pill" />
      </div>
      <Bone className="mt-4 h-8 rounded-[10px] bg-cloud/50" />
      {/* Панели: 168 + 84 + 114 и подписи над ними */}
      <div className="mt-3 space-y-2">
        {[168, 84, 114].map((h) => (
          <div key={h}>
            <Line className="h-2.5 w-24 ml-[46px] mb-1" />
            <Bone className="rounded-[8px] bg-cloud/30" style={{ height: h }} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** Вся страница — loading.tsx маршрута. */
export function EconomicsPageSkeleton() {
  return (
    <main className="max-w-[1240px] mx-auto px-8 pt-[164px] pb-16" aria-busy="true">
      <div className="text-center mb-[164px]">
        <h1 className="font-display text-[64px] leading-none font-medium tracking-[-0.035em]">Экономика</h1>
      </div>
      <div className="flex items-center gap-1.5 mb-5">
        <Bone className="h-10 w-[133px] rounded-pill" />
        <Bone className="h-10 w-[141px] rounded-pill" />
        <div className="ml-auto flex items-center gap-1.5">
          <Bone className="h-10 w-[214px] rounded-pill" />
          <Bone className="h-10 w-10 rounded-pill" />
        </div>
      </div>
      <div className="space-y-4">
        <section className="card p-5">
          <Bone className="h-4 w-24 my-1" />
          <Line className="h-2.5 w-72 mt-1.5" />
          <div className="mt-4 grid grid-cols-3 gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-[168px] rounded-[12px] bg-canvas px-4 py-3.5 flex gap-2.5">
                <Bone className="w-2 h-2 rounded-full mt-1.5 shrink-0" />
                <div className="flex-1">
                  <Bone className="h-3.5 w-3/4 mt-0.5" />
                  <Line className="h-2.5 w-full mt-3.5" />
                  <Line className="h-2.5 w-5/6 mt-2.5" />
                  <Line className="h-2.5 w-2/3 mt-2.5" />
                </div>
              </div>
            ))}
          </div>
        </section>
        <div className="grid grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="card p-5 min-h-[188px] flex flex-col">
              <Bone className="h-2.5 w-20" />
              <Bone className="h-10 w-32 mt-3" />
              <Line className="h-2.5 w-36 mt-3" />
              <Line className="h-1 w-full mt-auto rounded-full" />
            </div>
          ))}
        </div>
        <section className="card overflow-hidden">
          <div className="flex items-baseline justify-between gap-4 px-5 pt-5 pb-4">
            <h3 className="text-base font-medium">Год к году</h3>
            <Line className="h-2.5 w-56" />
          </div>
          <div className="h-[39px] bg-ink/[0.03] border-y border-cloud" />
          {YOY_GROUPS.map((n, g) => (
            <div key={g} className={g ? 'border-t border-cloud' : ''}>
              <Line className="h-2 w-16 ml-5 mt-4 mb-2.5" />
              {Array.from({ length: n }).map((_, i) => (
                <div
                  key={i}
                  className="h-[41px] border-t border-cloud/60 grid grid-cols-[minmax(0,1fr)_200px_200px_152px] items-center pl-5 pr-5"
                >
                  <Bone className="h-3 w-40" />
                  <Bone className="h-3 w-14 justify-self-end mr-4" />
                  <Line className="h-3 w-14 justify-self-end mr-4" />
                  <Line className="h-3 w-12 justify-self-end" />
                </div>
              ))}
            </div>
          ))}
          <div className="h-2" />
        </section>
        <section className="card p-5">
          <h3 className="text-base font-medium">Куда ушли деньги с 1 января</h3>
          <div className="mt-8 h-[176px] flex items-end justify-around">
            {[120, 40, 70, 50, 130, 24].map((h, i) => (
              <Bone key={i} className="w-11 rounded-[4px] bg-cloud/50" style={{ height: h }} />
            ))}
          </div>
          <div className="grid grid-cols-3 gap-6 mt-[76px] pt-5 border-t border-cloud/60">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i}>
                <Bone className="h-2.5 w-16" />
                <Bone className="h-6 w-24 mt-3" />
              </div>
            ))}
          </div>
        </section>
        <section className="card overflow-hidden">
          <div className="px-5 pt-5 pb-4">
            <h3 className="text-base font-medium">По уровням</h3>
          </div>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-[57px] border-t border-cloud flex items-center gap-6 px-4">
              <Bone className="h-3 w-20" />
              <Line className="h-3 w-14" />
              <Bone className="h-1.5 flex-1 rounded-full bg-cloud/50" />
            </div>
          ))}
        </section>
        <section className="card p-5">
          <h3 className="text-base font-medium">Зарплаты по 9-box</h3>
          <Line className="h-2.5 w-80 mt-1.5" />
          <div className="mt-4 flex gap-2.5">
            <div className="w-7 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: 9 }).map((_, i) => (
                  <Bone key={i} className="h-[128px] rounded-[14px] bg-cloud/30" />
                ))}
              </div>
              <Line className="h-2.5 w-28 mx-auto mt-3" />
            </div>
          </div>
          <div className="mt-4 pt-4 border-t border-cloud/60">
            <Line className="h-2.5 w-36" />
          </div>
        </section>
      </div>
    </main>
  );
}
