FROM dunglas/frankenphp:1-php8.4-alpine AS base

WORKDIR /app

RUN apk add --no-cache git unzip curl \
    && install-php-extensions \
    pdo_pgsql \
    pgsql \
    pdo_sqlite \
    redis \
    pcntl \
    intl \
    bcmath \
    opcache \
    zip \
    sodium \
    && printf "memory_limit=512M\n" > /usr/local/etc/php/conf.d/dockhub.ini

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

FROM base AS dev

ENV SERVER_NAME=":8000" \
    XDG_CONFIG_HOME="/tmp/caddy-config" \
    XDG_DATA_HOME="/tmp/caddy-data" \
    COMPOSER_HOME="/tmp/composer"

EXPOSE 8000

CMD ["frankenphp", "php-server", "--root", "/app/public", "--listen", ":8000"]

FROM base AS prod

COPY composer.json composer.lock ./
RUN composer install --no-dev --no-interaction --prefer-dist --optimize-autoloader --no-scripts

COPY . .
RUN rm -f bootstrap/cache/*.php \
    && mkdir -p storage/framework/cache/data storage/framework/sessions storage/framework/views storage/logs bootstrap/cache \
    && composer dump-autoload --optimize --no-dev \
    && chmod -R ug+rwX storage bootstrap/cache

ENV SERVER_NAME=":8000"
EXPOSE 8000

CMD ["frankenphp", "php-server", "--root", "/app/public", "--listen", ":8000"]
