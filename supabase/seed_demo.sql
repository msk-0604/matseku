-- =========================================================
-- リペアコール：テスト用データ（SQLだけで作る版）
--
-- 使い方
-- 1. Supabase の Authentication → Users →「Add user」→「Create new user」で、
--    自分のメールアドレスとパスワードを入力し、「Auto Confirm User」にチェックして作成
-- 2. 下の v_email を、そのメールアドレスに書き換える
-- 3. このファイルの中身をすべて SQL Editor に貼り付けて Run
--
-- 作るもの：サロン1件・顧客10人・来店記録・空き枠（明日から14日分）・メニュー3つ・営業時間
-- v_make_admin が true なら、管理画面（/admin）も開けるようにする
-- ※ そのユーザーのサロンが既にあれば、削除して作り直します（ほかのユーザーには触れません）
-- =========================================================

do $$
declare
  v_email      text    := 'your-email@example.com';  -- ← ここを書き換える
  v_make_admin boolean := true;

  v_user  uuid;
  v_salon uuid;
  v_cust  uuid;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  c       jsonb;
  d       int;
  i       int;
  v_day   date;
  v_hh    text;
  v_start timestamptz;
  v_visits int := 0;
  v_slots  int := 0;
begin
  select id into v_user from auth.users where lower(email) = lower(v_email);
  if v_user is null then
    raise exception 'ユーザー % が見つかりません。先に Authentication → Users → Add user で作成し、v_email を書き換えてください', v_email;
  end if;

  -- 既存のサロン（とその配下のデータ）を作り直す
  delete from public.salons where owner_user_id = v_user;

  insert into public.salons (owner_user_id, name, default_repair_days, subscription_status, trial_ends_at, referral_code)
  values (v_user, 'テストサロン Lash Bloom', 21, 'trialing', now() + interval '14 days',
          upper(substr(md5(gen_random_uuid()::text), 1, 8)))
  returning id into v_salon;

  -- 顧客10人と来店記録（days = 今日から何日前に来店したか、新しい順）
  for c in select * from jsonb_array_elements($json$[
    {"name":"青木 美咲","kana":"あおき みさき","phone":"09011112222","allergy":"グルーで目がしみやすい。低刺激グルーを使用","days":[24,47,70],"menu":"ボリュームラッシュ","price":8800,
     "design":{"technique":"ボリューム","length":{"left":{"inner":9,"center":11,"outer":12},"right":{"inner":9,"center":11,"outer":12}},"curl":["C","D"],"thickness":0.07,"count":400,"color":"ブラック","glue":"低刺激タイプ","next_note":"目尻を1mm長めに"}},
    {"name":"井上 さくら","kana":"いのうえ さくら","phone":"08033334444","allergy":null,"days":[10,33,55,80],"menu":"付け放題","price":6600,
     "design":{"technique":"シングル","length":{"left":{"inner":9,"center":10,"outer":11},"right":{"inner":9,"center":10,"outer":11}},"curl":["C"],"thickness":0.15,"count":140,"color":"ブラック","glue":"速乾タイプ","next_note":null}},
    {"name":"上田 あかり","kana":"うえだ あかり","phone":"07055556666","allergy":null,"days":[22],"menu":"シングル 120本","price":5500,
     "design":{"technique":"シングル","length":{"left":{"inner":8,"center":10,"outer":11},"right":{"inner":8,"center":10,"outer":11}},"curl":["J","C"],"thickness":0.15,"count":120,"color":"ブラック","glue":"速乾タイプ","next_note":"初回。次回はボリュームを提案"}},
    {"name":"加藤 由美","kana":"かとう ゆみ","phone":"09077778888","allergy":"花粉症（春は目がかゆくなりやすい）","days":[3,25,49],"menu":"フラットラッシュ","price":7700,
     "design":{"technique":"フラット","length":{"left":{"inner":10,"center":11,"outer":12},"right":{"inner":10,"center":11,"outer":12}},"curl":["CC"],"thickness":0.15,"count":130,"color":"ブラック","glue":"速乾タイプ","next_note":null}},
    {"name":"木村 真央","kana":"きむら まお","phone":null,"allergy":null,"days":[60,85],"menu":"付け放題","price":6600,
     "design":{"technique":"シングル","length":{"left":{"inner":9,"center":10,"outer":11},"right":{"inner":9,"center":10,"outer":11}},"curl":["C"],"thickness":0.15,"count":140,"color":"ブラック","glue":"速乾タイプ","next_note":null}},
    {"name":"佐藤 優花","kana":"さとう ゆうか","phone":"08012340000","allergy":null,"days":[28,50],"menu":"ボリュームラッシュ","price":8800,
     "design":{"technique":"ボリューム","length":{"left":{"inner":10,"center":11,"outer":12},"right":{"inner":10,"center":11,"outer":12}},"curl":["D"],"thickness":0.06,"count":500,"color":"ブラック","glue":"速乾タイプ","next_note":null}},
    {"name":"鈴木 杏奈","kana":"すずき あんな","phone":"09098765432","allergy":null,"days":[],"menu":null,"price":null,"design":{}},
    {"name":"田中 莉子","kana":"たなか りこ","phone":"08055551234","allergy":null,"days":[15,36],"menu":"ラッシュリフト","price":5500,
     "design":{"technique":"ラッシュリフト","next_note":"ロッドはMサイズ"}},
    {"name":"中村 彩花","kana":"なかむら あやか","phone":"07011223344","allergy":null,"days":[46,70,92],"menu":"シングル 100本","price":4950,
     "design":{"technique":"シングル","length":{"left":{"inner":8,"center":9,"outer":10},"right":{"inner":8,"center":9,"outer":10}},"curl":["J"],"thickness":0.12,"count":100,"color":"ブラック","glue":"速乾タイプ","next_note":null}},
    {"name":"山本 結衣","kana":"やまもと ゆい","phone":"09044445555","allergy":null,"days":[21],"menu":"ボリュームラッシュ","price":8800,
     "design":{"technique":"ボリューム","length":{"left":{"inner":9,"center":10,"outer":11},"right":{"inner":9,"center":10,"outer":11}},"curl":["C"],"thickness":0.07,"count":400,"color":"ブラック","glue":"速乾タイプ","next_note":null}}
  ]$json$::jsonb)
  loop
    insert into public.customers (salon_id, name, name_kana, phone, sensitive_consent, allergy_note, patch_test_on, memo)
    values (
      v_salon,
      c->>'name',
      c->>'kana',
      c->>'phone',
      c->>'allergy' is not null,
      c->>'allergy',
      case when c->>'allergy' is not null
           then v_today - ((c->'days'->>(jsonb_array_length(c->'days') - 1))::int + 3) end,
      case when jsonb_array_length(c->'days') = 0 then 'ホットペッパーから予約。来店前' end
    )
    returning id into v_cust;

    i := 0;
    for d in select (jsonb_array_elements_text(c->'days'))::int loop
      insert into public.visits (salon_id, customer_id, visited_at, menu, price, lash_design, note)
      values (
        v_salon, v_cust, v_today - d, c->>'menu', (c->>'price')::int,
        case when i = 0 then c->'design' else (c->'design') || '{"next_note":null}'::jsonb end,
        case when i = jsonb_array_length(c->'days') - 1 then 'ホットペッパー経由の初回' end
      );
      i := i + 1;
      v_visits := v_visits + 1;
    end loop;
  end loop;

  -- 空き枠：明日から14日間、火曜以外の 10:00 / 13:00 / 16:00（各90分）
  for i in 1..14 loop
    v_day := v_today + i;
    continue when extract(dow from v_day) = 2;
    foreach v_hh in array array['10:00', '13:00', '16:00'] loop
      v_start := (v_day::text || ' ' || v_hh)::timestamp at time zone 'Asia/Tokyo';
      insert into public.slots (salon_id, starts_at, ends_at) values (v_salon, v_start, v_start + interval '90 minutes');
      v_slots := v_slots + 1;
    end loop;
  end loop;

  -- 施術メニューと営業時間（火曜定休、10:00〜19:00、休憩13:00〜14:00）
  insert into public.menus (salon_id, name, duration_min, price, repair_days, sort_order) values
    (v_salon, '付け放題', 90, 6600, 21, 0),
    (v_salon, 'ボリュームラッシュ', 120, 8800, 28, 1),
    (v_salon, 'ラッシュリフト', 60, 5500, 35, 2);
  insert into public.business_hours (salon_id, weekday, opens_at, closes_at, break_start, break_end)
  select v_salon, wd, '10:00', '19:00', '13:00', '14:00' from unnest(array[0, 1, 3, 4, 5, 6]) as wd;

  -- 初期設定ウィザード：リペア日数は確定済みにしておく（LINEの接続と応答設定だけが残る）
  insert into public.events (salon_id, type, props) values (v_salon, 'setup_repair_days', '{"days":21}');

  if v_make_admin then
    insert into public.admins (user_id) values (v_user) on conflict do nothing;
  end if;

  raise notice 'サロン1件・顧客10人・来店記録%件・空き枠%枠を作成しました（管理画面：%）',
    v_visits, v_slots, case when v_make_admin then '有効' else 'なし' end;
end $$;
