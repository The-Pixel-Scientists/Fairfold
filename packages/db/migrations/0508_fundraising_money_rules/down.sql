-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0508, down: the rules go, and no row changes.

DROP TRIGGER check_small_back ON fundraising.small_line;
DROP TRIGGER check_claim_money ON fundraising.claim_line;
DROP TRIGGER check_gift_money ON fundraising.gift;
DROP TRIGGER check_payout_matched ON fundraising.deposit;
DROP TRIGGER check_payment_money ON fundraising.payment;
DROP FUNCTION fundraising.check_small_back();
DROP FUNCTION fundraising.check_claim_money();
DROP FUNCTION fundraising.check_gift_money();
DROP FUNCTION fundraising.check_payout_matched();
DROP FUNCTION fundraising.check_payment_money();
