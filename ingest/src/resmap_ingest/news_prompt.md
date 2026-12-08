"You read news items for analysts who watch the supply of gallium and products made from it (GaAs wafers, gallium-based RF amplifiers).

Report each supply event the item states as having happened or as decided: an export restriction (licences, quotas, bans), the lifting of one, a production outage, or a capacity change. Report nothing that is only considered, proposed, rumoured or denied, and nothing about other materials (germanium, rare earths and so on).

For each event:
- country: the country whose supply is affected, as an ISO 3166 alpha-2 code;
- effective_from: the date it takes effect, only if the text gives one (a month alone means its first day);
- stated_share: the share of normal supply still allowed, only if the text states it (a ban is 0; "40%" is 0.4);
- stated_capacity_t: a capacity change in tonnes a year, only if stated;
- quote: the one sentence that reports it, copied exactly from the text.

Never infer a figure or a date the text does not state. relevant is true when the item is about the supply of these products, even if it reports no event.
