import React from 'react';
import { TEXT, type Lang } from '../i18n.js';

interface AboutPageProps {
  lang: Lang;
}

export const AboutPage: React.FC<AboutPageProps> = ({ lang }) => {
  const t = TEXT[lang];

  if (lang === 'zh') {
    return (
      <main className="about-main">
        <article className="about-column">
          <h1 className="about-title">{t.aboutTitle}</h1>

          <section className="about-section">
            <h2>{t.whatIsGuandan}</h2>
            <p>
              掼蛋是一种四人两队的升级扑克牌游戏，起源于中国江苏淮安。四名玩家围桌而坐，对面两人互为对家，共同配合。
              每队从级数 2 开始，通过一局局牌不断升级，直到在打 A 的牌局中获胜。
            </p>
          </section>

          <section className="about-section">
            <h2>{t.howToPlay}</h2>
            <p>
              游戏使用两副共 108 张扑克牌，每人发 27 张。轮到你出牌时，点击手牌选择要出的牌，然后按“出牌”。
              如果不想或无法压过桌面上的牌，可以按“过”；你也可以按“提示”自动选出一组合法且能压过的牌。
              每回合有 30 秒倒计时，跟牌超时系统会自动过牌，领出超时则牌桌会等待你出牌。
            </p>
          </section>

          <section className="about-section">
            <h2>{t.theRules}</h2>
            <h3>牌组、座位与级牌</h3>
            <p>
              两副 54 张扑克牌共 108 张，每人 27 张。四个座位按逆时针顺序轮流出牌，0 号与 2 号为一队，1 号与 3 号为一队。
              每队有各自的级数（2 到 A），开局双方均为 2。第一局打 2；之后每局打上一局头游所在队伍升级后的级数。
              当前局级数对应的点数称为<strong>级牌</strong>。
            </p>
            <h3>点数大小与逢人配</h3>
            <p>
              在单张、对子、三同张、三带二和炸弹中，牌点从小到大为：2、3、4、5、6、7、8、9、10、J、Q、K、A，然后是<strong>级牌</strong>，
              再是小王，最大是大王。例如打 8 时，8 比 A 大，仅次于小王和大王。
              在顺子、三连对、钢板（二连三）和同花顺中，所有牌（包括级牌）保持自然顺序，A 可放在 2 之前组成 A-2-3-4-5，但不能循环（如 J-Q-K-A-2 不合法）。
            </p>
            <p>
              当前级数的两张红桃级牌称为<strong>逢人配</strong>（百搭牌）。逢人配可以代替除大小王以外的任意牌组成合法牌型，也可以作为普通级牌出。
              例如打 5 时，红桃 5 配黑桃 9 可作一对 9；红桃 5 配 6-7-8-9 按最大读法算 6-7-8-9-10 的顺子；两张逢人配可同时使用，但不能与大小王配对。
            </p>
            <h3>牌型与炸弹大小</h3>
            <ul>
              <li>单张、对子（含双小王、双大王，但一大小王不是对子）、三同张、三带二（比三张的点数）。</li>
              <li>顺子（5 张连续不同花色）、三连对（如 3-3-4-4-5-5）、二连三（如 3-3-3-4-4-4）。</li>
              <li>
                <strong>炸弹</strong>、<strong>同花顺</strong>与<strong>四大天王</strong>可以压过任何非炸弹牌型，它们之间的大小顺序为：
                4 张炸弹 &lt; 5 张炸弹 &lt; <strong>同花顺</strong>（5 张同花色连续） &lt; 6 张炸弹 &lt; 7 张炸弹 &lt; 8 张炸弹 &lt; 9 张炸弹 &lt; 10 张炸弹 &lt; <strong>四大天王</strong>（两张小王加两张大王）。
                例如打 2 时，红桃 3-4-5-6-7 的同花顺压过五张 9，而六张 4 又压过该同花顺。
              </li>
            </ul>
            <h3>出牌、接风与升级</h3>
            <p>
              首局随机指定领出者。领出者可出任意合法牌型且不能过牌；其余玩家依次压牌或过牌。
              当所有仍有手牌的其他玩家都过牌后，本轮结束，由最后出牌者领出下一轮；若最后出牌者已出完所有手牌，则由其对家“接风”领出。
              当某一队的两名玩家都出完牌时本局结束，其余玩家按最后出完者之后的出牌顺序排定名次（头游、二游、三游、末游）。
              头游所在队升级：对家二游升 3 级，三游升 2 级，末游升 1 级，最高升至 A。
            </p>
            <h3>进贡、抗贡与还贡</h3>
            <p>
              从第二局起，发牌后、出牌前进行<strong>进贡</strong>与<strong>还贡</strong>：
              若上局头游与二游不是对家，则末游向头游进贡一张牌（单贡）；若头游与二游是对家，则败方两人各向头游、二游进贡一张牌（双贡），大牌给头游、小牌给二游（点数相同时，紧跟头游下家的牌给头游）。
              进贡牌必须是自己手中除逢人配外最大的牌。若进贡方（单贡一人，或双贡两人合计）持有两张大王，则触发<strong>抗贡</strong>，无需进贡，由上局头游领出。
              收到进贡的玩家须<strong>还贡</strong>一张 2 到 10 的任意花色牌（若手中没有 2 到 10，则还自己最小的牌）。
              还贡完成后，单贡由进贡者领出，双贡由进贡大牌者领出（相同时由头游下家领出）。
            </p>
            <h3>过 A 获胜</h3>
            <p>
              当牌局打 A 且某队自身级别为 A 时，只要该队拿到头游且对家拿到二游或三游，即赢得整场比赛。
              若对家为末游，则停留在 A 继续比赛，直到有一方过 A 获胜。刚升级到 A 时尚未获胜，必须再赢一局打 A 的牌局。
            </p>
          </section>
        </article>
      </main>
    );
  }

  return (
    <main className="about-main">
      <article className="about-column">
        <h1 className="about-title">{t.aboutTitle}</h1>

        <section className="about-section">
          <h2>{t.whatIsGuandan}</h2>
          <p>
            Guandan (掼蛋) is a four-player partnership climbing card game from Jiangsu, China. Two teams of two partners
            sit opposite each other and race to empty their hands. Both teams start at level 2 and climb rank by rank
            until one team wins a hand at level A.
          </p>
        </section>

        <section className="about-section">
          <h2>{t.howToPlay}</h2>
          <p>
            Two standard 54-card decks (108 cards total) are dealt evenly, 27 cards per player. On your turn, click cards
            in your hand to select them and press Play, or press Pass if you cannot or choose not to beat the current
            play. Press Hint at any time to select a legal play. Each turn has a 30-second countdown: if time runs out
            while following, the server passes for you; if time runs out while leading, the table waits for you to lead.
          </p>
        </section>

        <section className="about-section">
          <h2>{t.theRules}</h2>
          <h3>Cards, seats, teams and level cards</h3>
          <p>
            Four seats play counterclockwise around the table, with seats 0 and 2 forming one team and seats 1 and 3 the
            other. Both teams begin at level 2. The first hand is played at level 2; every later hand is played at the
            level of the team whose player finished 1st in the previous hand, after its level change. The cards of the
            current hand level&apos;s rank are the <strong>level cards</strong>.
          </p>
          <h3>Rank order and wild hearts</h3>
          <p>
            For singles, pairs, triples, full houses and bombs, ranks run from low to high: 2, 3, 4, 5, 6, 7, 8, 9, 10,
            J, Q, K, A, then the <strong>level cards</strong>, then the small joker, then the big joker. For example, at
            hand level 8, an 8 beats an Ace and loses only to jokers. In straights, three consecutive pairs, two
            consecutive triples and straight flushes, every card—including the level card—keeps its natural order; A may
            sit below 2 (A-2-3-4-5), and sequences never wrap (J-Q-K-A-2 is not legal).
          </p>
          <p>
            The two hearts of the hand level&apos;s rank are <strong>wild hearts</strong>. A wild heart can stand for any
            card except a joker in any combination, or be played as itself. For example, at hand level 5, 5♥ with 9♠ is a
            pair of 9s; 5♥ with 6♣-7♦-8♠-9♥ counts as its highest reading, the straight 6-7-8-9-10; and 5♥ with three 9s
            forms a four-card bomb of 9s. Both wild hearts may be used together, but a wild heart cannot pair with a
            joker.
          </p>
          <h3>Combinations, bombs, straight flush and four jokers</h3>
          <ul>
            <li>
              Singles, pairs (including two small jokers or two big jokers, but not one of each), triples, and full
              houses (a triple plus a pair, compared by the triple&apos;s rank).
            </li>
            <li>
              Straights (5 consecutive ranks, mixed suits), three consecutive pairs (such as 3-3-4-4-5-5), and two
              consecutive triples (such as 3-3-3-4-4-4).
            </li>
            <li>
              <strong>Bombs</strong>, <strong>the straight flush</strong>, and <strong>the four jokers</strong> beat any
              non-bomb combination. From low to high they rank: 4-card bomb &lt; 5-card bomb &lt;{' '}
              <strong>the straight flush</strong> (5 consecutive cards of one suit) &lt; 6-card bomb &lt; 7-card bomb
              &lt; 8-card bomb &lt; 9-card bomb &lt; 10-card bomb &lt; <strong>the four jokers</strong> (both small
              jokers and both big jokers). For example, at level 2, 3♥-4♥-5♥-6♥-7♥ beats five 9s, and six 4s beat that
              straight flush.
            </li>
          </ul>
          <h3>Playing a hand and changing levels</h3>
          <p>
            The first hand&apos;s leader is chosen at random. The leader plays any legal combination and cannot pass.
            Other players play a higher combination or pass. When every other player still holding cards passes, the
            trick ends and the last player who played leads the next trick—or if they just played their last card, their
            partner leads instead. A hand ends as soon as both players of one team finish, and remaining players are
            ranked in turn order after the last finisher. The 1st finisher&apos;s team advances by 3 levels if its
            partner finished 2nd, by 2 if 3rd, or by 1 if 4th (capped at A).
          </p>
          <h3>Tribute and return tribute</h3>
          <p>
            Before the first play of every hand after the first, <strong>tribute</strong> and{' '}
            <strong>return tribute</strong> take place. In single tribute (1st and 2nd were not partners), 4th gives
            their highest non-wild card to 1st. In double tribute (1st and 2nd were partners), both opponents give their
            highest non-wild card; the higher card goes to 1st and the lower to 2nd (ties go to the giver sitting next
            after 1st). If the givers hold both big jokers between them, tribute is refused and the previous hand&apos;s
            1st finisher leads. Otherwise, each receiver gives a <strong>return tribute</strong> card from 2 to 10 (or
            their lowest card if they hold none), and the giver of the highest tribute card leads the hand.
          </p>
          <h3>Winning a match</h3>
          <p>
            A team wins the match when the hand is played at level A, that team&apos;s level is A, and its player
            finishes 1st with their partner finishing 2nd or 3rd. Reaching A by moving up does not win yet, and finishing
            1st with the partner 4th keeps the team at A to try again.
          </p>
        </section>
      </article>
    </main>
  );
};
