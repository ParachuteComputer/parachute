// T-1256 walkthrough: Trend on its own, as an applet would use it (Trend is in no screen skeleton yet), for the bench:
//   npm run bench -- scripts/walkthrough-t1256/trend.tsx --shots <dir> --states sample
import { Page, Section, Trend } from "parachute";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const week = (ys: number[]) => ys.map((y, i) => ({ x: days[i], y }));

export default function TrendScreen() {
  return (
    <Page title="Sleep" wide>
      <Section title="This week against the last two" note="Hours a night">
        <Trend label="Sleep is up to 7.5 hours this week, near the 8-hour goal; the two weeks before were flat near 6" table
          format={(n) => `${n} h`} target={{ value: 8, label: "Goal: 8 hours" }} series={[
            { name: "This week", points: week([6.5, 7, 6, 7.5, 7.5, 8, 7.5]) },
            { name: "Last week", points: week([6, 6.5, 6, 6.5, 6, 7, 6.5]) },
            { name: "Two weeks ago", points: week([5.5, 6, 6, 5.5, 6.5, 6, 6]) },
          ]} />
      </Section>
    </Page>
  );
}
