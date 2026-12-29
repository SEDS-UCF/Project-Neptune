#ifndef MS5803_H
#define MS5803_H

#include <stdint.h>

typedef struct {
    uint16_t prom_words[8];
} BarometerCalibration;

typedef struct {
    uint32_t raw_pressure;
    uint32_t raw_temperature;

} BarometerRawMeasurements;

typedef struct {
    void* handle;

    int32_t (*send_command)(void* handle, uint8_t command);

    int32_t (*read_response)(void* handle, uint8_t* data, uint16_t length);

    void (*delay_ms)(uint32_t milliseconds);

} BarometerContext;


typedef struct {
	float pressure_pa;
	float temperature_c;
} BarometerMeasurements;


int32_t ms5803_initialize(const BarometerContext* context, BarometerCalibration* calibration);
int32_t ms5803_read_raw_measurements(const BarometerContext* context, BarometerRawMeasurements* measurements);
int32_t ms5803_compensate_measurements(const BarometerCalibration* calibration, const BarometerRawMeasurements* raw_measurements, BarometerMeasurements* measurements);

#endif
