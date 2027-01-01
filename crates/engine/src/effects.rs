//! What effects do (CR 609): one function for each kind.

use crate::*;
use std::ops::{Deref, DerefMut};

/// Whose effect it is, from what, and what was chosen for it.
#[derive(Clone, Debug, Default)]
pub struct Doing {
    pub controller: Pid,
    pub source: Option<Oid>,
    pub source_zcc: Option<i32>,
    pub mana_ability_key: Option<Atom>,
    /// The mana chosen as a mana ability was activated.
    pub choice: Option<Val>,
    pub targets: Vec<Vec<TargetRef>>,
    pub x: i32,
    pub trigger: Option<TriggerInfo>,
    /// The player's answer to what this effect asked.
    pub answer: Option<ChoiceAnswer>,
    /// What this effect wrote down before it asked.
    pub memo: Map<Atom, Val>,
    /// Part of what `Game::resolving` says is resolving.
    pub resolving: bool,
    pub each_player: Option<Pid>,
    /// The one of them `for_each` is at.
    pub each_object: Option<ObjectRef>,
}
impl Doing {
    pub fn new(controller: Pid, source: Option<Oid>) -> Doing {
        Doing { controller, source, ..d() }
    }
    pub fn cx<'a>(&'a self, g: &'a Game, ev: &'a Events) -> Cx<'a> {
        Cx {
            g,
            controller: self.controller,
            source: self.source.and_then(|id| ability_source(g, id)),
            source_zcc: self.source_zcc,
            mana_ability_key: self.mana_ability_key,
            fresh: ev.fresh(),
            targets: &self.targets,
            x: self.x,
            trigger: self.trigger.as_ref(),
            resolution: if self.resolving { g.resolving.as_deref() } else { None },
            affected: self.each_object.and_then(|r| g.at(r)),
            each_player: self.each_player,
        }
    }
}
/// How far an effect got.
#[derive(Debug)]
pub enum Done {
    Yes,
    /// The engine can't do it: it is left to the players.
    No,
    Ask(PendingChoice),
    /// These instead of it, now.
    Expand(Vec<Node>),
    /// This resolves first, on its own.
    Enter(Box<Resolution>),
}
/// An effect being carried out.
pub struct Act<'a> {
    pub g: &'a mut Game,
    pub fx: &'a mut Doing,
    pub ev: &'a mut Events,
}
impl Deref for Act<'_> {
    type Target = Doing;
    fn deref(&self) -> &Doing {
        self.fx
    }
}
impl DerefMut for Act<'_> {
    fn deref_mut(&mut self) -> &mut Doing {
        self.fx
    }
}
impl Act<'_> {
    pub fn cx(&self) -> Cx<'_> {
        self.fx.cx(self.g, self.ev)
    }
    /// CR 107.1b: what comes out below zero is zero for an effect.
    pub fn amount(&self, a: &Val) -> i32 {
        self.signed(a).max(0)
    }
    /// CR 107.1b: but not for power, toughness and life totals, nor where it is only compared or added to something.
    pub fn signed(&self, a: &Val) -> i32 {
        amount_of(&self.cx(), a)
    }
    pub fn holds(&self, c: &Node) -> bool {
        eval_condition(c, &self.cx())
    }
    pub fn players(&self, r: &Val) -> Vec<Pid> {
        ref_players(&self.cx(), r.node())
    }
    pub fn objects(&self, r: &Val) -> Vec<Oid> {
        ref_objects(&self.cx(), r.node()).into_iter().map(|o| o.id).collect()
    }
    /// What this is from (CR 113.7a), even if it is gone.
    pub fn src(&self) -> Option<&GameObject> {
        self.fx.source.and_then(|id| ability_source(self.g, id))
    }
    pub fn source_name(&self) -> Atom {
        self.src().map_or(a!("an ability"), |o| name_of(self.g, o))
    }
    /// The resolution this is part of, if it is part of one.
    pub fn res(&mut self) -> Option<&mut Resolution> {
        if self.fx.resolving { self.g.resolving.as_deref_mut() } else { None }
    }
    /// An amount that may differ from player to player.
    pub fn per_player(&self, amount: &Val, players: &[Pid]) -> Vec<i32> {
        if !mentions(amount, k::each_player) {
            return vec![self.amount(amount); players.len()];
        }
        players.iter().map(|p| amount_of(&Cx { each_player: Some(*p), ..self.cx() }, amount).max(0)).collect()
    }
    /// The option chosen, or the question.
    fn option(&mut self, options: Vec<Atom>, text: impl FnOnce() -> Atom, wrong: &str) -> R<Result<usize, Done>> {
        let Some(ChoiceAnswer::ChooseOption(a)) = self.fx.answer.take() else {
            return Ok(Err(Done::Ask(AskChooseOption { player: self.controller, options, text: text(), source_name: self.source_name(), ..d() }.into())));
        };
        match options.iter().position(|o| *o == a.choice) {
            Some(i) => Ok(Ok(i)),
            None => bail!("{wrong}"),
        }
    }
}
/// Carry out an effect.
pub fn run_effect(g: &mut Game, e: &Node, fx: &mut Doing, ev: &mut Events) -> R<Done> {
    let a = &mut Act { g, fx, ev };
    match e.tag {
        k::adapt => fx_board::adapt(a, e),
        k::adapt_freely => fx_board::adapt_freely(a, e),
        k::add_counters => fx_board::add_counters(a, e),
        k::add_mana => add_mana(a, e),
        k::airbend => fx_cards::airbend(a, e),
        k::amass => fx_board::amass(a, e),
        k::attach => fx_board::attach(a, e),
        k::become_blocked => {
            for id in a.here(&e[k::what]) {
                become_blocked(a.g, id, a.ev);
            }
            Ok(Done::Yes)
        }
        k::become_copy => fx_board::become_copy(a, e),
        k::become_monarch => fx_choice::become_monarch(a, e),
        k::become_prepared => fx_board::become_prepared(a, e, true),
        k::become_renowned => fx_board::become_renowned(a),
        k::become_saddled => fx_board::become_saddled(a, e),
        k::become_unprepared => fx_board::become_prepared(a, e, false),
        k::blight => fx_board::blight(a, e),
        k::bolster => fx_board::bolster(a, e),
        // (Said of the ability itself: see `copy_spell`.)
        k::cant_be_copied => Ok(Done::Yes),
        k::cant_block_attacker => fx_board::cant_block_attacker(a, e),
        k::cascade => fx_spells::cascade(a),
        k::cast_among_free => fx_spells::cast_among_free(a, e),
        k::cast_copy_of => fx_spells::cast_copy_of(a, e),
        k::cast_free => fx_spells::cast_free(a, e),
        k::cast_from_hand => fx_spells::cast_from_hand(a, e),
        k::cast_paid => fx_spells::cast_paid(a, e),
        k::chain_copy => fx_spells::chain_copy(a, e),
        k::choose_among => fx_choice::choose_among(a, e),
        k::choose_counter => fx_board::choose_counter(a, e),
        k::choose_from_hand => fx_cards::choose_from_hand(a, e),
        k::choose_number => fx_choice::choose_number(a, e),
        k::choose_object => fx_choice::choose_object(a, e),
        k::choose_one => fx_choice::choose_one(a, e),
        k::choose_opponent => fx_choice::choose_opponent(a, e),
        k::bid_life => fx_choice::bid_life(a, e),
        k::change_words => fx_choice::change_words(a, e),
        k::choose_value => fx_choice::choose_value(a, e),
        k::clash => fx_cards::clash(a, e),
        k::class_level => fx_board::class_level(a, e),
        k::connive => fx_board::connive(a, e),
        k::control_player => fx_choice::control_player(a, e),
        k::copy_spell => fx_spells::copy_spell(a, e),
        k::counter => fx_spells::counter(a, e),
        k::craft_return => fx_cards::craft_return(a),
        k::create_token => fx_board::create_token(a, e),
        k::damage_unpreventable => fx_board::damage_unpreventable(a, e),
        k::day_night => day_night(a, e),
        k::deal_damage => fx_board::deal_damage(a, e),
        k::delayed => fx_choice::delayed(a, e),
        k::delayed_leave => fx_choice::delayed_leave(a, e),
        k::destroy => fx_board::destroy(a, e),
        k::dig => fx_cards::dig(a, e),
        k::discard => fx_cards::discard(a, e),
        k::discover => fx_spells::discover(a, e),
        k::double_counters => fx_board::double_counters(a, e),
        k::draw => fx_cards::draw(a, e),
        k::draw_one => draw_one(a, e),
        k::next_draw_instead => next_draw_instead(a, e),
        k::each_deals => fx_board::each_deals(a, e),
        k::emblem => fx_choice::emblem(a, e, false),
        k::encode => fx_cards::encode(a),
        k::encore => fx_board::encore(a),
        k::end_combat => fx_choice::end_combat(a),
        k::end_turn => fx_choice::end_turn(a),
        k::restart_game => fx_choice::restart_game(a, e),
        k::exchange_control => fx_board::exchange_control(a, e),
        k::redistribute_life => fx_choice::redistribute_life(a),
        k::choose_attackers => combat::choose_attackers(a),
        k::choose_untap_type => fx_choice::choose_untap_type(a),
        // Frankenstein's Monster: "If you can't, put this creature into its owner's graveyard instead of onto the battlefield."
        k::doesnt_enter => a.source.map_or(Ok(Done::Yes), |id| never_entered(a.g, id, a.ev).map(|_| Done::Yes)),
        k::skip_draw_step => fx_choice::skip_draw_step(a),
        k::exchange_life => fx_choice::exchange_life(a, e),
        k::exchange_text => fx_choice::exchange_text(a, e),
        k::exchange_life_stat => fx_choice::exchange_life_stat(a, e),
        k::exchange_with_card => fx_cards::exchange_with_card(a, e),
        k::exile_chosen => fx_cards::exile_chosen(a, e),
        k::exile_if_dies => fx_choice::exile_if_dies(a, e),
        k::exile_on_leave => fx_board::exile_on_leave(a, e),
        k::exchange_zones => fx_cards::exchange_zones(a, e),
        k::exile_top => fx_cards::exile_top(a, e),
        k::exile_until => fx_cards::exile_until(a, e),
        k::explore => fx_board::explore(a, e),
        k::extirpate => fx_cards::extirpate(a, e),
        k::extra_combat => fx_choice::extra_combat(a, e),
        k::extra_land => fx_choice::extra_land(a, e),
        k::extra_turn => fx_choice::extra_turn(a, e),
        k::fateseal => fx_cards::fateseal(a, e),
        k::fight => fx_board::fight(a, e),
        k::fight_distinct => fx_board::fight_distinct(a, e),
        k::flip_coin => fx_choice::flip_coin(a, e),
        k::for_each => fx_choice::for_each(a, e),
        k::forage => fx_cards::forage(a),
        k::collect_evidence => fx_cards::collect_evidence(a, e),
        // CR 701.31a, 311.7: there are no planes in the games it plays, so neither does anything.
        k::planeswalk => Ok(Done::Yes),
        k::ignore_this => fx_board::ignore_this(a),
        k::gain_control => fx_board::gain_control(a, e),
        k::gain_life => gain_life(a, e),
        k::game_result => fx_choice::game_result(a, e),
        k::get_counters => fx_choice::get_counters(a, e),
        k::get_designation => get_designation(a, e),
        k::give_gift => fx_choice::give_gift(a, e),
        k::goad => fx_board::goad(a, e),
        k::attacks_player => fx_board::attacks_player(a, e),
        k::ante => ante(a, e),
        k::perpetuate => perpetuate(a, e),
        k::bury => fx_cards::bury(a, e),
        k::copy_for_others => fx_spells::copy_for_others(a, e),
        k::store_results => fx_choice::store_results(a, e),
        k::reroll_stored => fx_choice::reroll_stored(a, e),
        k::own => own(a, e),
        k::mission_done => mission_done(a),
        k::grant_graveyard_cast => fx_spells::grant_graveyard_cast(a, e),
        k::grant_play => fx_spells::grant_play(a, e),
        k::grant_rebound => fx_spells::grant_rebound(a, e),
        k::resolves_elsewhere => fx_spells::resolves_elsewhere(a, e),
        k::becomes_plotted => fx_spells::becomes_plotted(a, e),
        k::harness => fx_board::harness(a),
        k::hideaway => fx_cards::hideaway(a, e),
        k::if_ => fx_choice::if_(a, e),
        k::increase_speed => fx_board::increase_speed(a, e),
        k::incubate => fx_board::incubate(a, e),
        k::keep_choose => fx_board::keep_choose(a, e),
        k::kinship => fx_cards::kinship(a, e),
        k::lock_untap => fx_board::lock_untap(a, e),
        k::look_at_hand => fx_cards::look_at_hand(a, e),
        k::look_at_top => fx_cards::look_top(a, e),
        k::look_face_down => fx_board::look_face_down(a, e),
        k::turn_face_up => fx_board::turn_face_up(a, e),
        k::reselect_attack => fx_board::reselect_attack(a, e),
        k::turn_face_down => fx_board::turn_face_down(a, e),
        k::become_foretold => fx_cards::become_foretold(a, e),
        k::friend_or_foe => fx_choice::friend_or_foe(a, e),
        k::look_sort => fx_cards::look_sort(a, e),
        k::lose_life => loses_life(a, e),
        k::madness_cast => fx_spells::madness_cast(a),
        k::mana_trigger_this_turn => fx_board::mana_trigger_this_turn(a, e),
        k::manifest => fx_cards::manifest(a, e),
        k::manual => fx_choice::manual(a, e),
        k::may => fx_choice::may(a, e),
        k::may_do => fx_choice::may_do(a, e),
        k::may_pay => fx_choice::may_pay(a, e),
        k::meld => fx_board::meld(a, e),
        k::mutate => merge::mutate(a, e),
        k::mill => fx_cards::mill(a, e),
        k::miracle_cast => fx_spells::miracle_cast(a),
        k::modify => fx_board::modify(a, e),
        k::monstrosity => fx_board::monstrosity(a, e),
        k::move_ => fx_cards::move_(a, e),
        k::move_chosen => fx_cards::move_chosen(a, e),
        k::move_counters => fx_board::move_counters(a, e),
        k::must_block => fx_board::must_block(a, e),
        k::myriad => fx_board::myriad(a),
        k::name_and_dig => fx_cards::name_and_dig(a, e),
        k::put_sticker => put_sticker(a, e),
        k::next_spell => fx_choice::next_spell(a, e),
        k::ninjutsu => fx_board::ninjutsu(a),
        k::stop_process => {
            if let Some(r) = a.res() {
                r.process_over = true;
            }
            Ok(Done::Yes)
        }
        k::lock_or_unlock => fx_board::lock_or_unlock(a, e),
        k::note_number => fx_choice::note_number(a, e),
        k::store_number => fx_choice::store_number(a, e),
        k::choose_sector => fx_choice::choose_sector(a),
        k::counter_if_destroys => fx_choice::counter_if_destroys(a, e),
        k::assist_cast => fx_choice::assist_cast(a),
        k::aim_spell => fx_spells::aim_spell(a, e),
        k::psychic_battle => fx_spells::psychic_battle(a, e),
        k::meddle => fx_spells::meddle(a, e),
        k::unmeddle => fx_spells::unmeddle(a, e),
        k::return_attached => fx_cards::return_attached(a, e),
        k::reincarnate => fx_cards::reincarnate(a, e),
        k::drain_mires => fx_board::drain_mires(a),
        k::choose_spell_cast => fx_choice::choose_spell_cast(a, e),
        k::note_mana => fx_choice::note_mana(a),
        k::note_all_mana => fx_choice::note_all_mana(a),
        k::cast_masked => fx_spells::cast_masked(a),
        k::play_as_told => fx_spells::play_as_told(a, e),
        k::opponents_may => fx_choice::opponents_may(a, e),
        k::paradigm => fx_spells::paradigm(a, e),
        k::double_x => fx_spells::double_x(a, e),
        k::double_mana => double_mana(a),
        k::conjure => fx_cards::conjure(a, e),
        k::copy_named => fx_cards::copy_named(a, e),
        k::learn => fx_cards::learn(a, e),
        k::lose_mana => lose_mana(a, e),
        k::tap_lands_for_mana => tap_lands_for_mana(a, e),
        k::pay_energy => fx_choice::pay_energy(a, e),
        k::phase_out => fx_board::phase_out(a, e),
        k::haunt => fx_cards::haunt(a, e),
        k::phase_out_proliferated => fx_board::phase_out_proliferated(a),
        k::piles => fx_cards::piles(a, e),
        k::play_exiled => fx_spells::play_exiled(a, e),
        k::play_free => fx_spells::play_free(a, e),
        k::player_counters_lost => fx_choice::player_counters_lost(a, e),
        k::player_effect => fx_choice::player_effect(a, e),
        k::players_do => fx_choice::players_do(a, e),
        k::plot => fx_cards::plot(a, e),
        k::populate => fx_board::populate(a, e),
        k::prevent => fx_choice::prevent(a, e),
        k::prevent_chosen_source => fx_choice::prevent_chosen_source(a, e),
        k::process => fx_cards::process(a, e),
        k::prohibit_casting => fx_choice::prohibit_casting(a, e),
        k::proliferate => fx_board::proliferate(a, e),
        k::put_counters => {
            let onto = a.here(&e[k::what]);
            fx_board::put_counters(a, onto)
        }
        k::put_from_milled => fx_cards::put_from_milled(a, e),
        k::trade_blocks => fx_board::trade_blocks(a, e),
        k::stop_blocking => fx_board::stop_blocking(a, e),
        k::block_now => fx_board::block_now(a, e, false),
        k::enters_blocking => fx_board::block_now(a, e, true),
        k::fight_each_other => fx_board::fight_each_other(a, e),
        k::end_goad => fx_board::end_goad(a, e),
        k::for_each_counter_kind => fx_board::for_each_counter_kind(a, e),
        k::skip_two_untaps => fx_board::skip_two_untaps(a, e),
        k::set_x => fx_spells::set_x(a, e),
        k::add_mana_cost => fx_kit::add_mana_cost(a, e),
        k::swap_phases => {
            swap_phases(a.g, a.ev);
            Ok(Done::Yes)
        }
        k::timesift => fx_choice::timesift(a),
        k::now_attacking => fx_board::now_attacking(a, e),
        k::gain_suspend => fx_cards::gain_suspend(a, e),
        k::reverse_turn_order => fx_cards::reverse_turn_order(a),
        k::put_lki_counters => fx_board::put_lki_counters(a, e),
        k::put_same_counters => fx_board::put_same_counters(a, e),
        k::radiation => fx_board::radiation(a),
        k::reanimate_attach => fx_board::reanimate_attach(a, e),
        k::reflexive => fx_choice::reflexive(a, e),
        k::regenerate => fx_board::regenerate(a, e),
        k::spare => fx_board::spare(a, e),
        k::remove_counters => fx_board::remove_counters(a, e),
        k::remove_from_combat => fx_board::remove_from_combat(a, e),
        k::reorder_graveyard => fx_cards::reorder_graveyard(a, e),
        k::reorder_top => fx_cards::reorder_top(a, e),
        k::repeat => fx_choice::repeat(a, e),
        k::process_steps | k::repeat_process => fx_choice::process_again(a, e),
        k::repeat_may => fx_choice::repeat_may(a, e),
        k::retarget => fx_spells::retarget(a, e),
        k::return_chosen => fx_cards::return_chosen(a, e),
        k::return_from_each_graveyard => fx_cards::return_from_each_graveyard(a, e),
        k::reveal_as_drawn => fx_cards::reveal_as_drawn(a),
        k::reveal_choose => fx_cards::reveal_choose(a, e),
        k::reveal_drawn => fx_cards::reveal_drawn(a),
        k::reveal_random => fx_cards::reveal_random(a, e),
        k::reveal_top => fx_cards::reveal_top(a, e),
        k::reveal_top_card => fx_cards::reveal_top_card(a),
        k::reveal_until => fx_cards::reveal_until(a, e),
        k::ring_tempts => fx_choice::ring_tempts(a),
        k::ripple => fx_spells::ripple(a, e),
        k::roll_die => fx_choice::roll_die(a, e),
        k::open_attraction => open_attraction(a, e),
        k::visit_attractions => visit_attractions(e),
        k::visited => visited(a, e),
        k::claim_prize => claim_prize(a, e),
        k::sacrifice => fx_board::sacrifice(a, e),
        k::sacrifice_choice => fx_board::sacrifice_choice(a, e),
        k::sacrifice_linked => fx_board::sacrifice_linked(a),
        k::scroll_rack => fx_cards::scroll_rack(a),
        k::scry => fx_cards::scry(a, e),
        k::search => fx_cards::search(a, e),
        k::secret_numbers => fx_choice::secret_numbers(a, e),
        k::split => fx_group::split(a, e),
        k::exile_piles => fx_group::exile_piles(a, e),
        k::pay_any_life => fx_choice::pay_any_life(a, e),
        k::note_type => fx_choice::note_type(a, e),
        k::divide_damage => fx_choice::divide_damage(a, e),
        k::guess_number => fx_group::guess_number(a, e),
        k::flip_for_life => fx_group::flip_for_life(e),
        k::set_life => fx_cards::set_life(a, e),
        k::shuffle => fx_cards::shuffles(a, e),
        k::shuffle_zones => fx_cards::shuffle_zones(a, e),
        k::skip_next => fx_choice::skip_next(a, e),
        k::skip_untap => fx_board::skip_untap(a, e),
        k::solve => fx_board::solve(a),
        k::soulbond_pair => fx_board::soulbond_pair(a, e),
        k::spell_enter_counters => fx_spells::spell_enter_counters(a, e),
        k::standing_rule => fx_choice::emblem(a, e, true),
        k::end_rule => fx_choice::end_rule(a),
        k::surveil => fx_cards::surveil(a, e),
        k::suspect => fx_board::suspect(a, e),
        k::suspend_cast => fx_spells::suspend_cast(a),
        k::suspend_tick => fx_spells::suspend_tick(a),
        k::swap_graveyard => fx_cards::swap_graveyard(a, e),
        k::sylvan_library => fx_cards::sylvan_library(a, e),
        k::tainted_pact => fx_cards::tainted_pact(a),
        k::take_initiative => fx_choice::take_initiative(a, e),
        k::tap => fx_board::tap(a, e, true),
        k::tap_choice => fx_board::tap_choice(a, e),
        k::tap_or_untap => fx_choice::tap_or_untap(a, e),
        k::tempting_offer => fx_choice::tempting_offer(a, e),
        k::transform => fx_board::transform(a, e),
        k::flip => fx_board::flip(a, e),
        k::turn_trigger => fx_board::turn_trigger(a, e),
        k::unattach => fx_board::unattach(a, e),
        k::end_aura => fx_board::end_aura(a),
        k::unless_does => fx_choice::unless_does(a, e),
        k::unless_pays => fx_choice::unless_pays(a, e),
        k::join_forces => fx_choice::join_forces(a, e),
        k::unlock => fx_board::unlock(a, e),
        k::untap => fx_board::tap(a, e, false),
        k::untap_chosen => fx_board::untap_chosen(a, e),
        k::venture => fx_choice::venture(a, e),
        k::vote => fx_choice::vote(a, e),
        k::wish => fx_cards::wish(a, e),
        k::wheel => fx_cards::wheel(a, e),
        _ => Ok(Done::No),
    }
}
/// CR 614.6: effects one after another, for what isn't resolving.
pub fn run_through(g: &mut Game, effects: &[Node], mut fx: Doing, ev: &mut Events) -> R {
    let mut list: Vec<Node> = effects.iter().rev().cloned().collect();
    while let Some(e) = list.pop() {
        match run_effect(g, &e, &mut fx, ev)? {
            Done::Expand(more) => list.extend(more.into_iter().rev()),
            // CR 615.5: a question can't be answered in the middle of an event. It is asked, and the rest done, right after.
            Done::Ask(_) => {
                list.push(e);
                list.reverse();
                let source = fx.source.and_then(|id| g.get(id)).map(|o| ObjectRef::new(o.id, o.zcc));
                let program = Some(CompiledProgram { effects: list, ..d() });
                g.owed_riders.push(StackEntry { kind: k::owed_draws, controller: fx.controller, source, program, targets: fx.targets, trigger: fx.trigger, x: fx.x, ..d() });
                return Ok(());
            }
            _ => {}
        }
        fx.memo = d();
    }
    Ok(())
}
/// Does the engine carry this kind of effect out?
pub fn has_effect(kind: Atom) -> bool {
    KINDS.with(|s| s.contains(&kind))
}
thread_local! {
    static KINDS: Set<Atom> = include_str!("effects.txt").split_whitespace().map(Atom::new).collect();
}

// --- mana (CR 106.4) -----------------------------------------------------------------------------------------------

fn add_mana(a: &mut Act, e: &Node) -> R<Done> {
    // Victory Chimes: "a player of your choice adds {C}".
    if let Some(p) = a.choice.as_ref().filter(|_| e[k::anyPlayer].t()).and_then(Val::word).filter(|p| live_players(a.g).contains(p)) {
        (a.fx.controller, a.fx.choice) = (p, None);
    }
    let you = a.controller;
    // Charmed Pendant: "For each colored mana symbol in the milled card's mana cost, add one mana of that color."
    if let Some(of) = e[k::of].opt() {
        let costs: Vec<ManaCost> = a.objects(&of.v()).iter().map(|id| ManaCost::parse(face_of(a.g, a.g.o(*id)).mana_cost)).collect();
        let mut all: Vec<Vec<Atom>> = vec![costs.iter().flat_map(|c| COLORS.into_iter().flat_map(|x| vec![x; c.specific[x].max(0) as usize])).collect()];
        // (Of a symbol that is two colors, one of them.)
        for h in costs.iter().flat_map(|c| c.hybrid.iter().chain(&c.phyrexian)) {
            let of: Vec<Atom> = h.iter().copied().filter(|c| COLORS.contains(c)).collect();
            all = all.iter().flat_map(|l| of.iter().map(|c| [&l[..], &[*c]].concat())).collect();
        }
        all.iter_mut().for_each(|l| l.sort_by_key(|c| COLORS.iter().position(|x| x == c)));
        let options: Vec<Val> = uniq(all.iter().map(|l| Atom::new(&l.iter().map(|c| c.s()).collect::<String>())))
            .iter()
            .map(|w| w.s().chars().map(|c| Atom::new(&c.to_string())).collect::<Vec<Atom>>().into())
            .collect();
        if all[0].is_empty() {
            return Ok(Done::Yes);
        }
        return Ok(Done::Expand(vec![e.without(&[k::of]).with(k::options, options)]));
    }
    if e[k::eachColor].t() && e.has(k::colorsAmong) {
        let colors = colors_among(a.g, you, e[k::colorsAmong].node(), a.src());
        if !colors.is_empty() {
            to_pool(a, colors, &d());
        }
        return Ok(Done::Yes);
    }
    let mut choice = a.choice.clone();
    if let Some(c) = e[k::combination].opt() {
        let n = a.amount(&c[k::amount]) as usize;
        if n == 0 {
            return Ok(Done::Yes);
        }
        // Omnath, Locus of All: "in any combination of its colors".
        let allowed = match c[k::of].opt() {
            Some(_) => a.objects(&c[k::of]).iter().flat_map(|id| chars(a.g, a.g.o(*id)).colors.iter().copied()).collect(),
            None => c[k::colors].to_atoms(),
        };
        if allowed.is_empty() {
            return Ok(Done::Yes);
        }
        let mix: Vec<Atom> = if let Some(w) = choice.as_ref().and_then(Val::word) {
            let mix: Vec<Atom> = w.s().chars().map(|c| Atom::new(&c.to_string())).collect();
            if mix.len() != n || !mix.iter().all(|c| allowed.contains(c)) {
                return Ok(Done::No);
            }
            mix
        } else {
            let mut mix = a.memo.get(k::mix).map_or(vec![], |v| v.to_atoms());
            if let Some(ChoiceAnswer::ChooseOption(x)) = a.fx.answer.take() {
                if !allowed.contains(&x.choice) {
                    bail!("Choose one of the colors.");
                }
                mix.push(x.choice);
            }
            a.memo.set(k::mix, mix.clone().into());
            if mix.len() < n {
                let text = f!("Choose the color of mana {} of {n}.", mix.len() + 1);
                return Ok(Done::Ask(AskChooseOption { player: you, options: allowed, text, source_name: a.source_name(), ..d() }.into()));
            }
            mix
        };
        to_pool(a, mix, &RestrictedMana { spend: e[k::spend].opt().cloned(), keep: e[k::keep].word(), ..d() });
        return Ok(Done::Yes);
    }
    let options = e[k::options].l();
    // "Add X mana in any combination of {U} and/or {R}."
    if e.has(k::times) && options.len() == 2 && options.iter().all(|o| o.l().len() == 1) && choice.is_none() && !e[k::allOne].t() {
        let n = a.amount(&e[k::times]) as usize;
        if n == 0 {
            return Ok(Done::Yes);
        }
        let of = |i: usize| mana_option(&options[i], a.src()).and_then(|m| m.first().copied());
        let (Some(x), Some(y)) = (of(0), of(1)) else { return Ok(Done::No) };
        let mixes: Vec<Vec<Atom>> = (0..=n).map(|i| [vec![x; n - i], vec![y; i]].concat()).collect();
        let labels = mixes.iter().map(|m| symbols(m)).collect();
        return Ok(match a.option(labels, || a!("Choose which mana to add."), "Choose one of the options.")? {
            Ok(i) => {
                to_pool(a, mixes[i].clone(), &d());
                Done::Yes
            }
            Err(ask) => ask,
        });
    }
    let any = e[k::anyColor].n();
    if (any > 0 || options.len() > 1) && choice.is_none() {
        let labels: Vec<Atom> = if any > 0 {
            any_color_choices(a.g, you, e[k::identity].t(), Some(e), a.src())
        } else {
            let chosen = a.src().and_then(|o| o.chosen.as_ref());
            let name = |s: Atom| match s {
                k::chosen => chosen.and_then(|c| c.color).unwrap_or(a!("?")),
                k::noted => chosen.and_then(|c| c.noted).unwrap_or(a!("?")),
                s => s,
            };
            options.iter().map(|o| symbols(&o.atoms().map(name).collect::<Vec<_>>())).collect()
        };
        if labels.is_empty() {
            return Ok(Done::Yes);
        }
        match a.option(labels.clone(), || a!("Choose which mana to add."), "Choose one of the options.")? {
            Ok(i) => choice = Some(if any > 0 { labels[i].into() } else { i.into() }),
            Err(ask) => return Ok(ask),
        }
    }
    let mut mana: Vec<Atom>;
    if any > 0 {
        let Some(color) = choice.as_ref().and_then(Val::word).filter(|c| MANA.contains(c) && (*c != k::C || e[k::anyType].t())) else { return Ok(Done::No) };
        let legal = |identity: bool, of: Option<&Node>| any_color_choices(a.g, you, identity, of, a.src()).contains(&color);
        // CR 106.7, 903.4f.
        if ((e.has(k::couldProduce) || e.has(k::colorsAmong) || e.has(k::named) || e.has(k::exiledColors)) && !legal(false, Some(e))) || (e[k::identity].t() && !legal(true, None))
        {
            return Ok(Done::No);
        }
        mana = vec![color; any as usize];
    } else {
        let i = choice.as_ref().and_then(Val::num).unwrap_or(if options.len() == 1 { 0 } else { -1 });
        match options.get(i as usize).and_then(|o| mana_option(o, a.src())) {
            Some(m) => mana = m,
            None => return Ok(Done::No),
        }
    }
    if e.has(k::times) {
        let t = &e[k::times];
        let n = if t[k::kind].is(k::devotion) && t[k::manaColor].t() {
            let colors: Vec<Atom> = mana.first().copied().filter(|c| *c != k::C).into_iter().collect();
            a.amount(&t.node().with(k::colors, colors).v())
        } else {
            a.amount(t)
        };
        mana = mana.repeat(n.max(0) as usize);
        if mana.is_empty() {
            return Ok(Done::Yes);
        }
    }
    // CR 106.6.
    let on_spent = e[k::abilities].nodes().find(|x| x.tag == k::triggered && x[k::trigger].node().tag == k::mana_spent).cloned();
    let haste = e[k::spentHaste].opt().map(|h| ManaHaste::read(&h.v()));
    let rider = e[k::spentRider].opt().cloned();
    let named = on_spent.is_some() || haste.is_some() || rider.is_some() || speaks_of_chosen(&e[k::spend]);
    let source = a.src().filter(|_| named).map(|o| ObjectRef::new(o.id, o.zcc));
    to_pool(
        a,
        mana,
        &RestrictedMana { spend: e[k::spend].opt().cloned(), keep: e[k::keep].word(), source, on_spent, haste, rider, commander_counters: e[k::spentCommanderCounters].t(), ..d() },
    );
    Ok(Done::Yes)
}
/// Drain Power: "Target player activates a mana ability of each land they control."
fn tap_lands_for_mana(a: &mut Act, e: &Node) -> R<Done> {
    let Some(player) = a.players(&e[k::who]).first().copied() else { return Ok(Done::Yes) };
    let order = match a.memo.get(k::order) {
        Some(l) => fx_kit::oids(Some(l)),
        None => a.g.board().filter(|o| o.controller == player && has_type(a.g, o, k::Land)).map(|o| o.id).collect(),
    };
    // (What it does, without which land it is and whose turn it isn't.)
    let label = |g: &Game, x: &Action| {
        let text = action_text(g, x);
        let does = text.split_once("]: ").map_or(text.as_str(), |t| t.1);
        Atom::new(does.strip_suffix(" (no mana right now)").unwrap_or(does))
    };
    for i in a.memo.get(k::i).map_or(0, Val::n) as usize..order.len() {
        let all = mana_actions_of(a.g, player, order[i]);
        let labels = || uniq(all.iter().map(|x| label(a.g, x)));
        let pick = match all.len() {
            0 => continue,
            1 => 0,
            _ => match a.fx.answer.take() {
                Some(ChoiceAnswer::ChooseOption(x)) => match all.iter().position(|y| label(a.g, y) == x.choice) {
                    Some(n) => n,
                    None => bail!("Choose one of those."),
                },
                _ => {
                    let options = labels();
                    a.memo.set(k::order, fx_kit::listed(&order));
                    a.memo.set(k::i, (i as i32).into());
                    return a.ask_option(player, options, f!("Which mana ability of {} do you activate?", name_of(a.g, a.g.o(order[i]))));
                }
            },
        };
        let Action::ActivateMana(x) = &all[pick] else { continue };
        let step = PlannedActivation { object: x.object, ability: x.ability as usize, choice: x.choice.clone(), bonus: x.bonus.clone(), costs: x.costs.clone(), ..d() };
        run_mana_ability(a.g, player, &step, a.ev, x.auto_tap == Some(true))?;
    }
    Ok(Done::Yes)
}
/// "Loses all unspent mana" (CR 106.4).
fn lose_mana(a: &mut Act, e: &Node) -> R<Done> {
    for p in a.players(&e[k::who]) {
        let ps = a.g.pm(p);
        let lost = ps.pool.total() + ps.restricted.iter().map(|r| r.amount).sum::<i32>();
        let (pool, restricted) = (std::mem::take(&mut ps.pool), std::mem::take(&mut ps.restricted));
        if let Some(r) = a.res() {
            r.lost_mana = Some(r.lost_mana.or0() + lost);
        }
        // Drain Power: "and you add the mana lost this way".
        if e.has(k::to) {
            let mut mana: Vec<Atom> = COLORS.into_iter().chain([k::C]).flat_map(|c| vec![c; pool[c].max(0) as usize]).collect();
            mana.extend(restricted.iter().flat_map(|r| vec![r.color; r.amount.max(0) as usize]));
            if !mana.is_empty() {
                to_pool(a, mana, &d());
            }
        }
        for _ in 0..if lost > 0 { player_rule(a.g, p, k::lost_mana_hurts) } else { 0 } {
            let n = life_loss(a.g, p, lost);
            lose_life(a.g, p, n, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// Doubling Cube: "Double the amount of each type of unspent mana you have." (as much again, with nothing said about how it is spent)
fn double_mana(a: &mut Act) -> R<Done> {
    let ps = a.g.p(a.controller);
    let mut mana: Vec<Atom> = COLORS.into_iter().chain([k::C]).flat_map(|c| vec![c; ps.pool[c].max(0) as usize]).collect();
    mana.extend(ps.restricted.iter().flat_map(|r| vec![r.color; r.amount.max(0) as usize]));
    if !mana.is_empty() {
        to_pool(a, mana, &d());
    }
    Ok(Done::Yes)
}
/// Any word that begins with "chosen"?
/// Does what it may be spent on hang on what made it ("the chosen type", "the last card exiled with this artifact")?
fn speaks_of_chosen(v: &Val) -> bool {
    match v {
        Val::Str(s) => s.s().starts_with("chosen"),
        Val::List(l) => l.iter().any(speaks_of_chosen),
        Val::Node(n) => n.fields.iter().any(|(key, v)| key.s().starts_with("chosen") || *key == k::exiledWithSource || speaks_of_chosen(v)),
        _ => false,
    }
}
pub fn symbols(mana: &[Atom]) -> Atom {
    Atom::new(&mana.iter().map(|c| format!("{{{c}}}")).collect::<String>())
}
/// Into the pool; or, if anything is said about how it may be spent, kept apart (CR 106.6).
fn to_pool(a: &mut Act, mana: Vec<Atom>, how: &RestrictedMana) {
    let player = a.controller;
    let mana = whitened(a.g, player, mana);
    let mut how = how.clone();
    if in_game(a.g, k::mana_from) {
        how.made = a.src().map(|o| maker(a.g, o));
    }
    let ps = a.g.pm(player);
    let plain = how.made.is_none() && how.spend.is_none() && how.keep.is_none() && how.on_spent.is_none() && how.haste.is_none() && how.rider.is_none() && !how.commander_counters;
    for c in &mana {
        if plain {
            ps.pool[*c] += 1;
        } else {
            ps.restricted.push(RestrictedMana { color: *c, amount: 1, ..how.clone() });
        }
    }
    let source = a.src().map(|o| o.id);
    a.ev.push(EvManaAdded { player, mana, source, spend: how.spend.clone(), ..d() });
}

// --- life, and the like ------------------------------------------------------------------------------------------------

/// CR 731.1.
fn day_night(a: &mut Act, e: &Node) -> R<Done> {
    set_day_night(a.g, if e[k::to].is(k::night) { k::night } else { k::day }, a.ev);
    Ok(Done::Yes)
}
/// CR 702.131a.
fn get_designation(a: &mut Act, e: &Node) -> R<Done> {
    give_designation(a.g, a.controller, e[k::name].a(), a.ev);
    Ok(Done::Yes)
}
fn gain_life(a: &mut Act, e: &Node) -> R<Done> {
    let players = a.players(&e[k::who]);
    for (p, n) in players.iter().zip(a.per_player(&e[k::amount], &players)) {
        apply_life_gain(a.g, *p, n, Some(a.controller), a.ev)?;
    }
    Ok(Done::Yes)
}
fn loses_life(a: &mut Act, e: &Node) -> R<Done> {
    // CR 119.3, 107.1b.
    let players = a.players(&e[k::who]);
    for (p, n) in players.iter().zip(a.per_player(&e[k::amount], &players)) {
        let n = n.max(0);
        // CR 119.8.
        if n > 0 && player_rule(a.g, *p, k::life_cant_change) > 0 {
            continue;
        }
        let lost = life_loss(a.g, *p, n);
        lose_life(a.g, *p, lost, a.ev);
        if let Some(r) = a.res().filter(|_| lost > 0) {
            r.life_lost = Some(r.life_lost.or0() + lost);
            r.lost_by.add(*p, lost);
        }
    }
    Ok(Done::Yes)
}
