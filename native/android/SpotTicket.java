package ir.nobitex.scanner.plugins;

import java.math.BigDecimal;
import java.util.UUID;

/** Only fixed-price spot against USDT. Inputs are validated before JSON serialization. */
final class SpotTicket {
    final String id, side, asset, amount, price, total, body;
    final long created = System.nanoTime();
    private static BigDecimal decimal(String n) {
        if (!n.matches("(?:0|[1-9][0-9]{0,11})(?:\\.[0-9]{1,12})?")) throw new IllegalArgumentException();
        BigDecimal value = new BigDecimal(n);
        if (value.signum()<=0) throw new IllegalArgumentException();
        return value.stripTrailingZeros();
    }
    SpotTicket(String direction, String base, String qty, String limit) {
        if (!(direction.equals("buy") || direction.equals("sell")) || !base.matches("[a-z0-9]{1,24}") || base.endsWith("usdt") || base.equals("rls") || base.equals("irt")) throw new IllegalArgumentException();
        side=direction; asset=base;
        BigDecimal a=decimal(qty), p=decimal(limit);
        amount=a.toPlainString(); price=p.toPlainString(); total=a.multiply(p).stripTrailingZeros().toPlainString();
        id="nb"+UUID.randomUUID().toString().replace("-", "").substring(0,22);
        body="{\"type\":\""+side+"\",\"execution\":\"limit\",\"srcCurrency\":\""+asset+"\",\"dstCurrency\":\"usdt\",\"amount\":\""+amount+"\",\"price\":\""+price+"\",\"clientOrderId\":\""+id+"\"}";
    }
    boolean expired() { return System.nanoTime()-created > 60000000000L; }
    String summary() {
        return (side.equals("buy")?"خرید":"فروش")+" اسپات با قیمت معین\n"+asset.toUpperCase(java.util.Locale.ROOT)+" / USDT\nمقدار: "+amount+"\nقیمت واحد (USDT): "+price+"\nارزش پیش از کارمزد (USDT): "+total+"\nشناسه: "+id+"\nممکن است فوراً اجرا شود. تأیید تا ۶۰ ثانیه معتبر است.";
    }
}
